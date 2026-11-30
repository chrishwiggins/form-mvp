#!/usr/bin/env python3
"""Build the top-N occupational-series CHANGES file from two full snapshots.

Ticket 2.3.2.2: "For Occupational Series, will show the 15 largest changes in
magnitude terms." This diffs two full federal-wide occupation snapshots (from
extract_fedscope_occupation_snapshot.py), ranks EVERY occupation by absolute
change, and writes the top-N to data/fedscope_occupation_changes.json for the
Federal Overview demographics "Changes" view.

Because the ranking is by |change| over the COMPLETE occ map (not a top-15 of
either endpoint), an occupation that grew or shrank sharply is caught even if it
sits mid-pack in headcount. Federal-wide scope (all agencies), matching the
federal_wide occupations chart of ticket 2.3.1.4.

Both endpoints must be true federal-wide totals over the same universe. The two
snapshots are computed identically (all agencies, one row per employee via the
cube's count), so the diff is a clean headcount delta per occupation. No OPM
<=10-cell masking concerns here: these are raw record-level cubes on both sides.

Usage:
  uv run python3 scripts/build_fedscope_occupation_changes.py \\
      --baseline dat/occ_snapshot_202409.json \\
      --current  dat/occ_snapshot_202605.json \\
      --top-n 15
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).parent.parent.absolute()
OUTPUT_FILE = PROJECT_ROOT / "data" / "fedscope_occupation_changes.json"


def load(p):
    return json.load(open(p))


def pct(old, new):
    if not old:
        return None  # undefined baseline; frontend renders "new" rather than a %
    return round((new - old) / old * 100, 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--baseline", required=True, help="Baseline occ snapshot JSON")
    ap.add_argument("--current", required=True, help="Current occ snapshot JSON")
    ap.add_argument("--top-n", type=int, default=15)
    args = ap.parse_args()

    baseline = load(args.baseline)
    current = load(args.current)

    bs = baseline.get("snapshot_date", "?")
    cs = current.get("snapshot_date", "?")
    if bs == cs:
        raise SystemExit(f"Baseline and current are the same snapshot ({bs}); refusing.")

    bocc = baseline.get("occupations", {})
    cocc = current.get("occupations", {})
    all_codes = set(bocc) | set(cocc)

    rows = []
    for code in all_codes:
        b = bocc.get(code)
        c = cocc.get(code)
        old = (b or {}).get("count", 0)
        new = (c or {}).get("count", 0)
        change = new - old
        if change == 0:
            continue
        # Prefer the current snapshot's title/family; fall back to baseline.
        info = c or b or {}
        rows.append(
            {
                "occ_code": code,
                "title": info.get("title", f"Unknown ({code})"),
                "family": info.get("family", ""),
                "category": info.get("category", ""),
                "baseline": old,
                "current": new,
                "change": change,
                "pct": pct(old, new),
            }
        )

    # Rank by magnitude of change (absolute), descending. Ties broken by the
    # larger current headcount so the bigger occupation sorts first.
    rows.sort(key=lambda r: (-abs(r["change"]), -r["current"]))
    top = rows[: args.top_n]
    for i, r in enumerate(top):
        r["rank"] = i + 1

    out = {
        "version": "1.0.0",
        "created": datetime.now().isoformat(),
        "source": f"FORM-computed from OPM FedScope record-level cubes ({bs} to {cs})",
        "periods": [bs, cs],
        "scope": "all_agencies",
        "description": (
            f"Top {args.top_n} occupational series by magnitude of headcount change, "
            f"federal-wide (all agencies), {bs} to {cs}."
        ),
        "baseline_total": baseline.get("total_employees", 0),
        "current_total": current.get("total_employees", 0),
        "top_n": args.top_n,
        "top_changes": top,
    }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")

    print(f"Wrote {OUTPUT_FILE}")
    print(f"  Period {bs} -> {cs}; {len(all_codes)} occupations diffed, top {len(top)} kept.")
    print(f"  Federal total {out['baseline_total']:,} -> {out['current_total']:,}")
    print("\n  Rank  Change      Occupation")
    for r in top:
        sign = "+" if r["change"] >= 0 else ""
        pcttxt = f"{sign}{r['pct']}%" if r["pct"] is not None else "(new)"
        print(f"  {r['rank']:>2}.  {sign}{r['change']:>8,}  {r['title']} [{pcttxt}]")


if __name__ == "__main__":
    main()
