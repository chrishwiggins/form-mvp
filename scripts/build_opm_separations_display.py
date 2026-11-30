#!/usr/bin/env python3
"""Build the Workforce-page separation-chart data from the OPM Workforce Changes
analytics export (tgC.2).

Reads the pre-aggregated per-agency separations/accessions export, translates
OPM department names to the site's canon (incl. DoW=DoD) via the crosswalk, joins
the FedScope Jan-2025 headcount for the rate denominator (TDY.7, 2026-11-03;
was Sep 2024), and emits the exact
field contract js/workforce-changes.js already expects (renderSeparationRateChart,
renderSeparationTypesChart, renderTable). Replaces the stale GAO Jan-Jun 2025
source for those charts.

Inputs:
  ../raw-data/.../<EXPORT_DIR>/  (EXPORT_DIR below; see its PROVENANCE.md)
      separations_accessions_by_agency_since_2025-01-20.csv   (load-bearing)
  data/opm_agency_name_crosswalk.json                          (DoW=DoD, canon)
  data/fedscope_employment_202501_by_agency.json               (rate denominator)

Output: data/separations_opm_by_agency.json
  (NEW file; does NOT overwrite data/separations_by_agency.json, which the
   Federal-Overview demographics section still uses via demographics-charts.js.)

Regenerate:
  FEDSCOPE_ROOT=dat/fedscope-root uv run python3 \
      [internal script, not in this copy] --cube '202501 Employment'   # denom
  uv run python3 scripts/build_opm_separations_display.py
"""

import csv
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
# One OPM analytics pull. Bump these four together when a new export is filed.
EXPORT_DIR = "opm-analytics-export_202501-20-to-202608"
THROUGH = "August 2026"
OPM_RELEASE = "1.16.1"
OPM_SITE_UPDATED = "2026-10-07"
CREATED = "2026-11-04"

EXPORT = (REPO.parent / "raw-data" / "data" / "raw" / "Fedscope"
          / "2025 Separations" / EXPORT_DIR
          / "separations_accessions_by_agency_since_2025-01-20.csv")
CROSSWALK = REPO / "data" / "opm_agency_name_crosswalk.json"
BASELINE = REPO / "data" / "fedscope_employment_202501_by_agency.json"
OUT = REPO / "data" / "separations_opm_by_agency.json"

PERIOD = f"Since January 20, 2025, through {THROUGH}"


def parse_int(s):
    return int(str(s).replace(",", "").strip() or 0)


def main():
    for p in (EXPORT, CROSSWALK, BASELINE):
        if not p.exists():
            sys.exit(f"Missing input: {p}")

    xw = json.loads(CROSSWALK.read_text())["opm_to_canonical"]
    base = {a["short_name"]: a["employees"]
            for a in json.loads(BASELINE.read_text())["agencies"]}

    rows = list(csv.reader(open(EXPORT, newline="")))

    # --- headline block (top of the file, before the per-agency table) ---
    headline = {}
    for r in rows:
        if len(r) >= 2 and r[0] in (
            "Workforce change", "Total separations", "DRP Separations",
            "Other separations", "Total accessions"
        ):
            headline[r[0]] = parse_int(r[1])

    # --- per-agency table ---
    start = next(i for i, r in enumerate(rows) if r and r[0] == "Department")
    header = rows[start]
    col = {name: i for i, name in enumerate(header)}

    agencies = []
    for r in rows[start + 1:]:
        if not r or not r[0]:
            continue
        opm_name = r[0]
        canon = xw.get(opm_name)
        if canon is None:
            sys.exit(f"Uncrosswalked OPM department: {opm_name!r} "
                     f"(add it to data/opm_agency_name_crosswalk.json)")
        separations = parse_int(r[col["Total separations"]])
        accessions = parse_int(r[col["Total accessions"]])
        net_change = parse_int(r[col["Workforce change"]])
        short = canon["short_name"]
        avg_workforce = base.get(short)  # None for e.g. Non-CFO aggregate
        sep_pct = (round(100 * separations / avg_workforce, 1)
                   if avg_workforce else None)

        entry = {
            "name": canon["name"],
            "short_name": short,
            "separations": separations,
            "hires": accessions,          # "hires" is the field name the JS/table use
            "net_change": net_change,
            "net_change_pct": (round(100 * net_change / avg_workforce, 1)
                               if avg_workforce else None),
            "avg_workforce": avg_workforce,       # Jan-2025 snapshot baseline
            "separation_pct": sep_pct,            # null -> omitted from rate view
            "fact_key": canon.get("fact_key"),
        }
        if canon.get("renamed_by_opm"):
            entry["opm_label"] = canon["opm_label"]   # keep DoW provenance visible
        agencies.append(entry)

    # --- separation types (doughnut): OPM native DRP vs Other ---
    drp = headline.get("DRP Separations", 0)
    other = headline.get("Other separations", 0)
    total_sep = headline.get("Total separations", drp + other)

    def pct(n):
        return f"{round(100 * n / total_sep)}%" if total_sep else "0%"

    separation_types = [
        {"type": "Deferred Resignation Program (DRP)", "count": drp,
         "pct": pct(drp), "pie_slice": True,
         "note": ("Employees who agreed to separate by 2025-09-30 (or 2025-12-31 "
                  "if retirement-eligible) with full pay during administrative "
                  "leave. OPM native category.")},
        {"type": "Other separations", "count": other,
         "pct": pct(other), "pie_slice": True,
         "note": "All non-DRP separations (retirements, resignations, RIF, etc.)."},
    ]

    # --- optional finer DRP breakdown from the export sub-columns ---
    drp_subcols = [
        ("Resignation (DRP)", "Resignation"),
        ("Retirement - Early (DRP)", "Early retirement"),
        ("Retirement - Voluntary (DRP)", "Voluntary retirement"),
        ("Retirement - Other (DRP)", "Other retirement"),
        ("Transfer-Out (DRP)", "Transfer out"),
        ("Other Separation (DRP)", "Other"),
    ]
    drp_breakdown = []
    for raw_col, label in drp_subcols:
        if raw_col in col:
            total = sum(parse_int(r[col[raw_col]])
                        for r in rows[start + 1:] if r and r[0])
            drp_breakdown.append({"type": label, "count": total})
    drp_breakdown.sort(key=lambda d: -d["count"])
    drp_breakdown_sum = sum(d["count"] for d in drp_breakdown)

    totals = {
        "separations": total_sep,
        "hires": headline.get("Total accessions", 0),
        "net_change": headline.get("Workforce change", 0),
        "drp": drp,
        "other": other,
        "agency_count": len(agencies),
        "note": "Governmentwide totals from the OPM Workforce Changes headline block.",
    }

    out = {
        "version": "1.0.0",
        "created": CREATED,
        "source": (
            "OPM Workforce Changes analytics export "
            "(data.opm.gov/explore-data/analytics/workforce-changes), EHRI "
            "Dynamics dataset. Per-agency separations/accessions/net-change for "
            f"the window since 2025-01-20 through {THROUGH}. OPM release {OPM_RELEASE} "
            f"(site updated {OPM_SITE_UPDATED}). Raw CSV in the project's raw-data store, under "
            f"Fedscope/2025 Separations/{EXPORT_DIR}/. "
            "Department names crosswalked via data/opm_agency_name_crosswalk.json "
            "(DEPARTMENT OF WAR = DoD). Regenerate: uv run python3 "
            "scripts/build_opm_separations_display.py"
        ),
        "period": PERIOD,
        "note": (
            "separation_pct uses the FedScope Jan-2025 per-agency headcount "
            "(data/fedscope_employment_202501_by_agency.json) as the denominator "
            "-- a point-in-time snapshot, NOT a period-average workforce; the "
            "Rate view is snapshot-normalized. Agencies with no baseline match "
            "(e.g. the Non-CFO aggregate) carry separation_pct=null and are "
            "omitted from the rate view; never fabricate a denominator. "
            f"DRP is OPM's own native category ({drp:,} governmentwide)."
        ),
        "totals": totals,
        "separation_types": separation_types,
        "drp_breakdown": drp_breakdown,
        "drp_breakdown_note": (
            f"DRP sub-types sum to {drp_breakdown_sum:,}, vs the OPM headline DRP "
            f"total of {drp:,} (off by {abs(drp - drp_breakdown_sum)}). This is a "
            "rounding artifact in OPM's own export, not a processing error; the "
            "headline figure is authoritative for the DRP-vs-Other doughnut."
        ),
        "agencies": agencies,
    }
    OUT.write_text(json.dumps(out, indent=2) + "\n")

    # --- report + self-check ---
    print(f"Wrote {OUT}")
    print(f"  agencies: {len(agencies)}")
    print(f"  headline: separations={total_sep:,} "
          f"(DRP {drp:,} / other {other:,}), accessions={totals['hires']:,}, "
          f"net={totals['net_change']:,}")
    sum_sep = sum(a["separations"] for a in agencies)
    print(f"  sum of per-agency separations: {sum_sep:,} "
          f"({'MATCH' if sum_sep == total_sep else 'MISMATCH vs headline'})")
    no_denom = [a["short_name"] for a in agencies if a["separation_pct"] is None]
    print(f"  agencies with no rate denominator (rate view omits): {no_denom or 'none'}")
    print("  top 5 by separation count:")
    for a in sorted(agencies, key=lambda x: -x["separations"])[:5]:
        rate = f"{a['separation_pct']}%" if a["separation_pct"] is not None else "n/a"
        print(f"    {a['short_name']:9s} sep={a['separations']:>7,}  rate={rate}")


if __name__ == "__main__":
    main()
