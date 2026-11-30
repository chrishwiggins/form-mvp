#!/usr/bin/env python3
"""
Build a fedscope_changes-shaped JSON from two demographics snapshots.

** READ THIS BEFORE SHIPPING THE OUTPUT OF THIS SCRIPT TO PROD. **

The legacy `extract_fedscope_changes.py` parsed OPM's pre-built Sep 2024 vs
Mar 2025 summary delta files. OPM's redesigned Federal Workforce Data
release (Apr 2026+) does not include pre-built delta files in the same
shape, so this builder reconstructs the changes file by diffing two
demographics snapshots produced by `extract_fedscope_demographics.py`.

The output is NOT equivalent to OPM's pre-built delta files:
  - OPM's pre-built files mask cells with 10 or fewer employees
    (rows tagged AGY="10_OR_LESS"). This script does not; it sums
    every record. Our totals will exceed OPM's published totals
    systematically.
  - OPM applies internal pay-plan reconciliations between releases
    (the FBI Pay Schedule was reorganized in 2025, for example).
    This script just groups by the pay_plan_code field as published
    in each snapshot.
  - "Sep 2024" vs "Apr 2026" mixes end-of-FY24 with mid-FY26, which
    is a different cadence than OPM's quarterly snapshot deltas.

Before exposing self-computed deltas on the prod site, QA them by
running this script against Sep 2024 vs Mar 2025 (a period where
OPM publishes its own deltas) and comparing row-by-row. If our
numbers diverge from OPM's by more than a few tenths of a percent,
debug the bias before extending to post-Mar-2025 periods.

The methodology page section #fedscope-changes documents this caveat
for readers.

Workflow:
  1. Run `extract_fedscope_demographics.py` against the BASELINE cube
     (e.g. 202409 Sep 2024). Save the resulting JSON aside.
  2. Run `extract_fedscope_demographics.py` against the CURRENT cube
     (e.g. 202604 Apr 2026). That overwrites data/fedscope_demographics.json.
  3. Run this script with the two snapshot paths to produce
     data/fedscope_changes.json.

Output schema matches the legacy file (so the JS frontend keeps working):

  {
    "version": "2.0.0",
    "created": "...",
    "source": "OPM ... (baseline ... vs current ...)",
    "periods": ["<baseline_yyyymm>", "<current_yyyymm>"],
    "description": "Workforce changes: GS grade shifts, subagency headcounts",
    "agencies": {
      "AG": {
        "code": "AG",
        "name": "Department of Agriculture",
        "gs_changes": [
          {"grade": "GS-1", "baseline": ..., "current": ..., "change": ..., "pct": ...},
          ...
        ],
        "subagency_changes": [
          {"name": "...", "baseline": ..., "current": ..., "change": ..., "pct": ...},
          ...
        ]
      },
      ...
    }
  }

Usage:
  python3 scripts/build_fedscope_changes_from_snapshots.py \\
      --baseline /tmp/fedscope_demographics_202409.json \\
      --current  data/fedscope_demographics.json
"""

import argparse
import json
import sys
from datetime import datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).parent.parent.absolute()
OUTPUT_FILE = PROJECT_ROOT / "data" / "fedscope_changes.json"


def load(p):
    return json.load(open(p))


def pct(old, new):
    if not old:
        return 0
    return round((new - old) / old * 100, 1)


def grade_label(code):
    """code is like '01', '02', '**' (Non-GS), or 'REDACTED'."""
    if code == "**":
        return "Non-GS"
    if code == "REDACTED":
        return "Withheld"
    try:
        return f"GS-{int(code)}"
    except ValueError:
        return code


def diff_gs(baseline_agency, current_agency):
    """Produce [{grade, baseline, current, change, pct}] per GS grade.

    Skips Non-GS (**) and Withheld (REDACTED) so the chart matches the
    legacy GS-only view.
    """
    bd = {x["code"]: x["count"] for x in baseline_agency.get("gs_distribution", [])}
    cd = {x["code"]: x["count"] for x in current_agency.get("gs_distribution", [])}
    rows = []
    for code in (
        "01",
        "02",
        "03",
        "04",
        "05",
        "06",
        "07",
        "08",
        "09",
        "10",
        "11",
        "12",
        "13",
        "14",
        "15",
    ):
        old = bd.get(code, 0)
        new = cd.get(code, 0)
        rows.append(
            {
                "grade": grade_label(code),
                "baseline": old,
                "current": new,
                "change": new - old,
                "pct": pct(old, new),
            }
        )
    return rows


def diff_age(baseline_agency, current_agency):
    """Produce [{code, label, baseline, current, change, pct}] per age bracket.

    Age is a clean headcount-per-bracket that sums to the agency total in both
    snapshots (no pay-plan reconciliation, no ≤10 masking concerns beyond the
    symmetric raw-vs-published gap), so the delta is honest. Preserves the
    canonical A-K bracket order from the current snapshot's age_distribution.
    """
    bd = {x["code"]: x for x in baseline_agency.get("age_distribution", [])}
    cd = {x["code"]: x for x in current_agency.get("age_distribution", [])}
    order = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"]
    rows = []
    for code in order:
        b = bd.get(code)
        c = cd.get(code)
        if b is None and c is None:
            continue
        label = (c or b).get("label", code)
        old = (b or {}).get("count", 0)
        new = (c or {}).get("count", 0)
        rows.append(
            {
                "code": code,
                "label": label,
                "baseline": old,
                "current": new,
                "change": new - old,
                "pct": pct(old, new),
            }
        )
    return rows


def diff_subagencies(baseline_agency, current_agency):
    """Produce [{name, baseline, current, change, pct}] per subagency."""
    bd = {code: sub for code, sub in baseline_agency.get("subagencies", {}).items()}
    cd = {code: sub for code, sub in current_agency.get("subagencies", {}).items()}

    rows = []
    seen = set()
    for code, sub in cd.items():
        old = bd.get(code, {}).get("total_employees", 0)
        new = sub.get("total_employees", 0)
        rows.append(
            {
                "code": code,
                "name": sub.get("name", code),
                "baseline": old,
                "current": new,
                "change": new - old,
                "pct": pct(old, new),
            }
        )
        seen.add(code)
    # Catch subagencies present in baseline but disappeared in current
    for code, sub in bd.items():
        if code in seen:
            continue
        old = sub.get("total_employees", 0)
        rows.append(
            {
                "code": code,
                "name": sub.get("name", code),
                "baseline": old,
                "current": 0,
                "change": -old,
                "pct": -100.0 if old else 0,
            }
        )
    # Sort by absolute change descending (matches legacy ordering)
    rows.sort(key=lambda r: -abs(r["change"]))
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--baseline", required=True, help="Path to baseline demographics JSON")
    ap.add_argument("--current", required=True, help="Path to current demographics JSON")
    ap.add_argument(
        "--no-gs",
        action="store_true",
        help=(
            "Omit per-GS-grade gs_changes arrays from the output. Use this until "
            "the GS-grade loader bias is resolved and re-validated against an "
            "OPM-published period. QA v3 (2026-07-18) confirmed the bias does NOT "
            "cancel in the change column (DoD current GS drops to 0; TD GS-13 "
            "current +97%%), so GS-grade must not be surfaced. Agency-total and "
            "subagency-total columns validate within 0.1%% (except HUD -4.87%%, a "
            "known subagency-reorg artifact) and are safe to ship."
        ),
    )
    args = ap.parse_args()

    baseline = load(args.baseline)
    current = load(args.current)

    bs = baseline.get("snapshot_date", "?")
    cs = current.get("snapshot_date", "?")
    print(f"Baseline snapshot: {bs}")
    print(f"Current  snapshot: {cs}")
    if bs == cs:
        sys.exit(
            "Baseline and current are the same snapshot date; refusing to write empty changes file."
        )

    b_agencies = baseline.get("agencies", {})
    c_agencies = current.get("agencies", {})
    common_codes = sorted(set(b_agencies.keys()) & set(c_agencies.keys()))
    print(f"Common agencies: {len(common_codes)}")

    output = {
        "version": "2.1.0",
        "created": datetime.now().isoformat(),
        "source": f"FORM-computed from OPM FedScope record-level cubes ({bs} → {cs})",
        "periods": [bs, cs],
        "description": f"Workforce changes between {bs} and {cs}: GS grade shifts, age-bracket shifts, and subagency headcount changes.",
        "agencies": {},
    }

    if args.no_gs:
        output["gs_suppressed"] = True
        output["gs_suppressed_reason"] = (
            "Per-GS-grade deltas omitted: the self-computed GS breakdown carries a "
            "systematic bias vs OPM's published grades that does not cancel in the "
            "change column (QA 2026-07-18). Agency-total and subagency-total deltas "
            "are validated against OPM's Sep 2024 - Mar 2025 pre-built file within 0.1%."
        )

    for code in common_codes:
        ba = b_agencies[code]
        ca = c_agencies[code]
        entry = {
            "code": code,
            "name": ca.get("name") or ba.get("name") or code,
            "subagency_changes": diff_subagencies(ba, ca),
            "age_changes": diff_age(ba, ca),
            "baseline_total": ba.get("total_employees", 0),
            "current_total": ca.get("total_employees", 0),
            "net_change": ca.get("total_employees", 0) - ba.get("total_employees", 0),
        }
        if not args.no_gs:
            entry["gs_changes"] = diff_gs(ba, ca)
        # DATA.65: an agency assembled from several FedScope codes (Defense =
        # DD + AR + NV + AF) carries per-code totals in both snapshots; emit the
        # per-code change so the headcount tooltip can show the breakdown.
        if ba.get("components") and ca.get("components"):
            bc = {c["code"]: c for c in ba["components"]}
            cc = {c["code"]: c for c in ca["components"]}
            entry["fedscope_codes"] = ca.get("fedscope_codes") or sorted(cc)
            entry["components"] = [
                {
                    "code": k,
                    "name": cc[k]["name"],
                    "baseline": bc.get(k, {}).get("total_employees", 0),
                    "current": cc[k]["total_employees"],
                    "change": cc[k]["total_employees"] - bc.get(k, {}).get("total_employees", 0),
                }
                for k in sorted(cc)
            ]
        output["agencies"][code] = entry

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w") as f:
        json.dump(output, f, indent=2)
        f.write("\n")

    print(f"\nWrote {OUTPUT_FILE}")
    # Print a small headline summary
    print("\nHeadline net changes:")
    for code in common_codes:
        a = output["agencies"][code]
        sign = "+" if a["net_change"] >= 0 else ""
        pct_change = pct(a["baseline_total"], a["current_total"])
        print(
            f"  {a['name']:50}  {a['baseline_total']:>9,} → {a['current_total']:>9,}  ({sign}{a['net_change']:,}, {pct_change:+.1f}%)"
        )


if __name__ == "__main__":
    main()
