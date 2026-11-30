#!/usr/bin/env python3
"""Build per-agency occupation top-15 WITH a change-vs-baseline column (ticket 2.5.3).

Ticket 2.5 rebuilds the "OPM Job Types by Agency" view: enter with an agency
dropdown (2.5.1), show the top-15 occupational categories (2.5.2), and add a
column for the change in each category vs the January 2025 baseline, or Sep 2024
if January is hard (2.5.3). Until TDY.7 (2026-11-03) we held no January 2025
cube, so the baseline was Sep 2024. TDY.7 stages Jan 2025 from OPM's API parquet
([internal script, not in this copy]), and the default baseline is now 202501.

For each of the 24 CFO Act agencies (data/cfo_act_agencies.json, via the
occupations extractor's TARGET_AGENCIES) this emits the agency's CURRENT (August 2026 as of 2026-11-04)
top-15 occupational series, each annotated with its baseline count and the
change. A category that is top-15 now may not have been top-15 at the baseline,
so we need the FULL per-agency occ map at both endpoints (not a top-15 of each).

Reuse, not re-implementation:
  - current month (FWD pipe cube): extract_fedscope_occupations.process_employment_data
    gives agency_occ_counts[agency][occ] over the full cube (the SAME function
    that built the live data/fedscope_occupations.json, so the current numbers
    match that file exactly, no drift).
  - Jan 2025 (fwd_record, staged from parquet): the same extractor as the current month.
  - Sep 2024 (comma cube, still supported with --baseline-cube "202409 Employment"):
    parsed here with the DTagy agency for each AGYSUB and the EMPLOYMENT count;
    occ titles come from DTocc.txt via
    extract_fedscope_occupation_snapshot.load_occ_titles_comma.

Governmentwide and per-agency totals are cross-checked in the run output.

Usage:
  uv run python3 [internal script, not in this copy] --month 202501
  FEDSCOPE_ROOT=dat/fedscope-root uv run python3 scripts/build_agency_occupation_changes.py \\
      --current "dat/fedscope-root/202608 Employment/Full Data Files/employment_202608_1.txt" \\
      --baseline-cube "202501 Employment"
"""

from __future__ import annotations

import argparse
import csv
import importlib.util
import json
import re
from collections import defaultdict
from datetime import datetime
from pathlib import Path

import fedscope_agency

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent
OUTPUT_FILE = PROJECT_ROOT / "data" / "agency_occupation_changes.json"


def _load(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPT_DIR / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_occ = _load("extract_fedscope_occupations")  # TARGET_AGENCIES, process_employment_data
_snap = _load("extract_fedscope_occupation_snapshot")  # load_occ_titles_comma, _norm_occ
_demo = _load("extract_fedscope_demographics")  # discover_cube

TARGET_AGENCIES = _occ.TARGET_AGENCIES


def process_comma_by_agency(fact_file: Path, dtocc_file: Path):
    """Sep 2024 comma cube -> agency_occ_counts[agency][occ] for tracked agencies.

    FACTDATA has no agency column, so the agency is the AGY that the cube's own
    DTagy.txt gives for the record's AGYSUB (NEXT item 116: never the AGYSUB
    prefix). occ is OCC, count is EMPLOYMENT.
    """
    titles = _snap.load_occ_titles_comma(dtocc_file)
    dtagy = fedscope_agency.load_dtagy(fedscope_agency.dtagy_path(fact_file))
    agency_occ = defaultdict(lambda: defaultdict(int))
    total = 0
    print(f"  Processing {fact_file.name} (comma, by agency)...")
    with open(fact_file, encoding="latin-1") as f:
        reader = csv.DictReader(f)
        for i, row in enumerate(reader):
            agy = fedscope_agency.comma_agency((row.get("AGYSUB", "") or ""), dtagy)
            agy = _occ.MERGE_INTO_AGENCY.get(
                agy, agy
            )  # DATA.65: AR/NV/AF -> DD, same rule as the current-cube extractor
            if agy not in TARGET_AGENCIES:
                continue
            occ = _snap._norm_occ(row.get("OCC", ""))
            if not occ:
                continue
            try:
                c = int(row["EMPLOYMENT"])
            except ValueError, KeyError:
                c = 0
            agency_occ[agy][occ] += c
            total += c
            if (i + 1) % 500000 == 0:
                print(f"    {i + 1:,} rows...")
    return agency_occ, titles, total


def norm_current(agency_occ_counts):
    """The FWD extractor keys occ codes bare; normalize to 4-char zfill so they
    join with the comma baseline (which we zfill in _norm_occ)."""
    out = {}
    for agy, occs in agency_occ_counts.items():
        m = defaultdict(int)
        for occ, n in occs.items():
            m[_snap._norm_occ(occ)] += n
        out[agy] = m
    return out


def pct(old, new):
    if not old:
        return None  # no baseline -> frontend shows "new"
    return round((new - old) / old * 100, 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--current", type=Path, required=True, help="current FWD Employment .txt (employment_YYYYMM_1.txt)")
    ap.add_argument(
        "--baseline-cube", default="202501 Employment", help="Baseline cube folder name"
    )
    ap.add_argument("--top-n", type=int, default=15)
    args = ap.parse_args()

    print("=" * 60)
    print("Per-agency occupation top-15 + change vs baseline (ticket 2.5)")
    print("=" * 60)

    # Current cube, full per-agency maps, via the same function that built
    # the live fedscope_occupations.json.
    print(f"Current cube: {args.current.name}")
    cur_agency_raw, _cur_fed, cur_titles = _occ.process_employment_data(args.current)
    cur_agency = norm_current(cur_agency_raw)

    # Baseline, full per-agency maps. A Sep 2024 baseline is a comma cube.
    # TDY.7: the Jan 2025 baseline is a record-level (fwd_record) file staged
    # from OPM's parquet by [internal script, not in this copy], so it goes
    # through the same extractor as the current cube.
    base_cube = _demo.discover_cube(args.baseline_cube)
    base_fact = base_cube["fact_files"][0]
    print(f"Baseline cube ({base_cube['snapshot_date']} {base_cube['format']}):")
    if base_cube["format"] == "fwd_record":
        base_raw, _base_fed, base_titles = _occ.process_employment_data(base_fact)
        base_agency = norm_current(base_raw)
    elif base_cube["format"] == "comma":
        dtocc = base_fact.parent / "DTocc.txt"
        if not dtocc.is_file():
            raise SystemExit(f"DTocc.txt not found next to {base_fact}")
        base_agency, base_titles, _base_total = process_comma_by_agency(base_fact, dtocc)
    else:
        raise SystemExit(f"Unsupported baseline cube format {base_cube['format']}")

    base_date = base_cube["snapshot_date"]
    m = re.search(r"employment_(\d{4})(\d{2})_", args.current.name)
    if not m:
        raise SystemExit(f"cannot read YYYYMM from {args.current.name}")
    cur_date = f"{m.group(1)}-{m.group(2)}"

    agencies_out = {}
    for code, name in TARGET_AGENCIES.items():
        cur = cur_agency.get(code, {})
        base = base_agency.get(code, {})
        cur_total = sum(cur.values())
        base_agency_total = sum(base.values())

        # Rank current occupations desc, take top-N, attach baseline + change.
        ranked = sorted(cur.items(), key=lambda kv: -kv[1])[: args.top_n]
        occ_rows = []
        for rank, (occ, cur_n) in enumerate(ranked, 1):
            base_n = base.get(occ, 0)
            info = cur_titles.get(occ) or base_titles.get(occ) or {}
            occ_rows.append(
                {
                    "rank": rank,
                    "occ_code": occ,
                    "title": info.get("title", f"Unknown ({occ})"),
                    "family": info.get("family") or info.get("group", ""),
                    "current": cur_n,
                    "baseline": base_n,
                    "change": cur_n - base_n,
                    "pct": pct(base_n, cur_n),
                    "percentage": round(cur_n / cur_total * 100, 1) if cur_total else 0.0,
                }
            )
        agencies_out[code] = {
            "code": code,
            "name": name,
            "current_total": cur_total,
            "baseline_total": base_agency_total,
            "unique_occupations": len(cur),
            "top_occupations": occ_rows,
        }

    out = {
        "version": "1.0.0",
        "created": datetime.now().isoformat(),
        "source": (
            f"FORM-computed from OPM FedScope Employment cubes ({base_date} {base_cube['format']} "
            f"baseline, {cur_date} FWD current). Per-agency top-15 occupational "
            "series with change vs baseline. Current per-agency counts use the same "
            "extractor as data/fedscope_occupations.json. "
            "Regenerate: uv run python3 scripts/build_agency_occupation_changes.py "
            f"--current <may2026 cube> --baseline-cube '{args.baseline_cube}'"
        ),
        "baseline_date": base_date,
        "current_date": cur_date,
        "top_n": args.top_n,
        "agencies": agencies_out,
    }

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")

    print(f"\nWrote {OUTPUT_FILE}")
    print(f"  Baseline {base_date} -> current {cur_date}; {len(agencies_out)} agencies.")
    print("\n  Agency   current    baseline   net")
    for code, a in agencies_out.items():
        net = a["current_total"] - a["baseline_total"]
        print(f"  {code:>3}   {a['current_total']:>9,}  {a['baseline_total']:>9,}  {net:>+8,}")
    # Spot-check one agency's top-3.
    va = agencies_out.get("VA")
    if va:
        print("\n  VA top-3 (current / change):")
        for o in va["top_occupations"][:3]:
            sign = "+" if o["change"] >= 0 else ""
            print(f"    {o['title']}: {o['current']:,} ({sign}{o['change']:,})")


if __name__ == "__main__":
    main()
