#!/usr/bin/env python3
"""Build the multi-agency FY24-vs-FY25 contractor scatter dataset.

The technical lead (2026-07-20): "make the scatterplot have, below it, 15 binary toggles
so i can turn on and off different agencies easily." The scatter needs all
15 agencies' paired FY24/FY25 amounts client-side, which the progressive
table pipeline cannot provide (it loads one agency at a time). This script
precomputes the pairs.

Source: the full per-agency files in ../proprietary-data/contractors/ (post-DER.7
these carry uei per row). Pairing FY24-to-FY25 within an agency joins by
UEI when both rows have one, else by exact name, mirroring the table's
mergeContractorYears semantics.

Output: data/contractor_scatter.json
  {agencies: {code: {name, points: [[fy24, fy25, name, uei], ...],
              paired, fy24_only, fy25_only}}, ...meta}
Points are capped at the TOP_N largest (by max of the two years) per
agency, stated in the meta, and only pairs with positive spending in both
years are included (log axes cannot show zero); the excluded counts are
kept per agency so the frontend footnote can state them.

Usage: uv run python3 scripts/build_contractor_scatter.py
       uv run python3 scripts/build_contractor_scatter.py --agency gsa   # B6: add/refresh one

--agency (repeatable) recomputes only those agencies and keeps every other
agency's entry in the existing output exactly as it is.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).parent.parent.absolute()
DAT_DIR = ROOT.parent / "proprietary-data" / "contractors"
OUTPUT = ROOT / "data" / "contractor_scatter.json"

TOP_N = 1500

AGENCIES = {
    "state": "State", "va": "Veterans Affairs", "doj": "Justice",
    "ag": "Agriculture", "commerce": "Commerce", "hhs": "Health and Human Services",
    "education": "Education", "dhs": "Homeland Security", "defense": "Defense",
    "treasury": "Treasury", "labor": "Labor", "energy": "Energy",
    "transportation": "Transportation", "hud": "Housing and Urban Development",
    "usaid": "USAID",
}
# B6: the other CFO Act agencies, labelled like the 15 above (the canonical name
# without "Department of"). setdefault leaves the original labels unchanged.
sys.path.insert(0, str(ROOT / "scripts"))
import cfo_act  # noqa: E402

for _a in cfo_act.load():
    AGENCIES.setdefault(
        _a["key"], _a["name"].replace("Department of the ", "").replace("Department of ", "")
    )


def load_rows(key, fy):
    path = DAT_DIR / f"{key}_contractors_fy{fy}.json"
    if not path.exists():
        # Small agencies never got a the project's proprietary data repository copy; fall back to this repository.
        path = ROOT / "data" / "contractors" / f"{key}_contractors_fy{fy}.json"
        if not path.exists():
            return []
    return json.loads(path.read_text()).get("contractors", [])


def index_rows(rows):
    by_uei, by_name = {}, {}
    for r in rows:
        if r.get("uei") and r["uei"] not in by_uei:
            by_uei[r["uei"]] = r
        name = (r.get("name") or "").strip().upper()
        if name and name not in by_name:
            by_name[name] = r
    return by_uei, by_name


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--agency", action="append", default=[],
                    help="only recompute this agency (repeatable); others kept from the existing output")
    args = ap.parse_args()
    only = set(args.agency)
    prior = json.loads(OUTPUT.read_text()) if (only and OUTPUT.exists()) else None
    out_agencies = dict(prior["agencies"]) if prior else {}
    for key, label in AGENCIES.items():
        if only and key not in only:
            continue
        r24 = load_rows(key, 2024)
        r25 = load_rows(key, 2025)
        if not r25:
            continue
        u24, n24 = index_rows(r24)
        matched24 = set()
        pairs = []
        fy25_only = 0
        for r in r25:
            m = None
            if r.get("uei") and r["uei"] in u24:
                m = u24[r["uei"]]
            else:
                m = n24.get((r.get("name") or "").strip().upper())
            if m is None:
                fy25_only += 1
                continue
            matched24.add(id(m))
            x = m.get("amount") or 0
            y = r.get("amount") or 0
            if x > 0 and y > 0:
                pairs.append((x, y, r.get("name") or "Unknown", r.get("uei") or m.get("uei")))
        fy24_only = len(r24) - len(matched24)
        pairs.sort(key=lambda p: -max(p[0], p[1]))
        dropped_cap = max(0, len(pairs) - TOP_N)
        out_agencies[key] = {
            "name": label,
            "points": [[round(x), round(y), n, u] for x, y, n, u in pairs[:TOP_N]],
            "paired_positive": len(pairs),
            "capped_out": dropped_cap,
            "fy24_only": fy24_only,
            "fy25_only": fy25_only,
        }
        print(f"  {key:>14}: {len(pairs):>6} pairs ({dropped_cap} beyond top-{TOP_N}), "
              f"fy24-only {fy24_only}, fy25-only {fy25_only}")

    out = {
        "version": "1.0.0",
        "created": datetime.now().isoformat(),
        "source": (
            "Paired from the per-agency USASpending contractor files "
            "([private data repo]/contractors), FY2024 and FY2025, joined by UEI when "
            "both rows carry one, else by exact name (same semantics as the "
            "table's year merge). Top "
            f"{TOP_N} pairs per agency by larger-year spending. "
            "Regenerate: uv run python3 scripts/build_contractor_scatter.py"
        ),
        "top_n": TOP_N,
        "agencies": out_agencies,
    }
    OUTPUT.write_text(json.dumps(out) + "\n")
    total = sum(len(a["points"]) for a in out_agencies.values())
    print(f"Wrote {OUTPUT} ({len(out_agencies)} agencies, {total:,} points)")


if __name__ == "__main__":
    main()
