#!/usr/bin/env python3
"""Build a FULL federal-wide occupation snapshot from one FedScope cube.

Ticket 2.3.2.2 needs the "15 largest occupational-series changes in magnitude"
between two snapshots. The live data/fedscope_occupations.json only persists the
top-15 per scope, so an occupation that grew a lot but is not in either
snapshot's top-15 would be invisible to a diff. This script therefore emits the
COMPLETE occ_code -> count map (federal-wide, all agencies) for a single cube,
so build_fedscope_occupation_changes.py can rank every occupation by |change|.

Two cube formats are supported (same two the demographics extractor handles):
  - Sep 2024 comma cube  (FACTDATA_SEP2024.TXT + DTocc.txt dimension file):
    OCC (4-digit code), EMPLOYMENT (count), title/family/category via DTocc join.
  - May 2026 FWD pipe cube (employment_YYYYMM_*.txt): occupational_series_code,
    count, and inline occupational_series / occupational_group /
    occupational_category.

Output (federal-wide, all agencies; NOT filtered to the 15 tracked ones, to
match the federal_wide scope of ticket 2.3.1.4):

  {
    "version": "1.0.0",
    "snapshot_date": "2024-09",
    "source": "...",
    "total_employees": <int>,
    "unique_occupations": <int>,
    "occupations": {
      "0610": {"title": "NURSE", "family": "...", "category": "...", "count": 106123},
      ...
    }
  }

Usage:
  uv run python3 scripts/extract_fedscope_occupation_snapshot.py \\
      --cube "202409 Employment" --out dat/occ_snapshot_202409.json
  uv run python3 scripts/extract_fedscope_occupation_snapshot.py \\
      --cube "202605 Employment" --out dat/occ_snapshot_202605.json

--cube matches a folder under the FedScope root (see the demographics extractor's
discover_cube). If omitted, the newest cube on disk is used.
"""

from __future__ import annotations

import argparse
import csv
import json
from collections import defaultdict
from datetime import datetime
from pathlib import Path

# Reuse the cube-discovery logic from the demographics extractor so cube paths
# and format detection stay in one place.
import importlib.util

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent

_demo_spec = importlib.util.spec_from_file_location(
    "extract_fedscope_demographics", SCRIPT_DIR / "extract_fedscope_demographics.py"
)
_demo = importlib.util.module_from_spec(_demo_spec)
_demo_spec.loader.exec_module(_demo)


def _norm_occ(code: str) -> str:
    """Normalize an occupation code to a 4-char zero-padded string.

    Both cubes use 4-digit occ series codes; the comma cube writes them
    zero-padded already ('0006'), and the FWD cube likewise, but zfill(4)
    makes the two endpoints join cleanly regardless.
    """
    code = (code or "").strip()
    return code.zfill(4) if code else ""


def load_occ_titles_comma(dtocc_file: Path) -> dict[str, dict[str, str]]:
    """Sep 2024: map OCC -> {title, family, category} from DTocc.txt.

    DTocc columns: OCCTYP, OCCTYPT, OCCFAM, OCCFAMT, OCC, OCCT.
    OCCT is like '0006-CORRECTIONAL INSTITUTION ADMINISTRATION'; strip the
    leading code so the title matches the FWD cube's bare title text.
    """
    titles: dict[str, dict[str, str]] = {}
    with open(dtocc_file, encoding="latin-1") as f:
        reader = csv.DictReader(f)
        for row in reader:
            occ = _norm_occ(row.get("OCC", ""))
            if not occ:
                continue
            occt = (row.get("OCCT", "") or "").strip()
            # Strip a leading "CODE-" prefix if present.
            if "-" in occt:
                occt = occt.split("-", 1)[1].strip()
            titles[occ] = {
                "title": occt,
                "family": (row.get("OCCFAMT", "") or "").strip(),
                "category": (row.get("OCCTYPT", "") or "").strip(),
            }
    return titles


def process_comma(fact_file: Path, dtocc_file: Path) -> tuple[dict, dict, int]:
    """Sep 2024 comma cube: aggregate EMPLOYMENT by OCC across ALL agencies."""
    titles = load_occ_titles_comma(dtocc_file)
    counts: dict[str, int] = defaultdict(int)
    total = 0
    print(f"  Processing {fact_file.name} (comma)...")
    with open(fact_file, encoding="latin-1") as f:
        reader = csv.DictReader(f)
        for i, row in enumerate(reader):
            occ = _norm_occ(row.get("OCC", ""))
            if not occ:
                continue
            try:
                c = int(row["EMPLOYMENT"])
            except (ValueError, KeyError):
                c = 0
            counts[occ] += c
            total += c
            if (i + 1) % 500000 == 0:
                print(f"    {i + 1:,} rows...")
    return counts, titles, total


def process_fwd(fact_files: list[Path]) -> tuple[dict, dict, int]:
    """May 2026 FWD pipe cube: aggregate `count` by occupational_series_code."""
    counts: dict[str, int] = defaultdict(int)
    titles: dict[str, dict[str, str]] = {}
    total = 0
    for path in fact_files:
        print(f"  Processing {path.name} (fwd)...")
        with open(path, encoding="utf-8") as f:
            reader = csv.DictReader(f, delimiter="|")
            for i, row in enumerate(reader):
                occ = _norm_occ(row.get("occupational_series_code", ""))
                if not occ:
                    continue
                try:
                    c = int(row.get("count", "1") or "1")
                except ValueError:
                    c = 1
                counts[occ] += c
                total += c
                if occ not in titles:
                    titles[occ] = {
                        "title": (row.get("occupational_series", "") or "").strip(),
                        "family": (row.get("occupational_group", "") or "").strip(),
                        "category": (row.get("occupational_category", "") or "").strip(),
                    }
                if (i + 1) % 500000 == 0:
                    print(f"    {i + 1:,} rows...")
    return counts, titles, total


def main():
    ap = argparse.ArgumentParser(description="Full federal-wide occupation snapshot from one cube")
    ap.add_argument("--cube", default=None, help="Cube folder name (e.g. '202409 Employment'); default = newest")
    ap.add_argument("--out", type=Path, required=True, help="Output JSON path")
    args = ap.parse_args()

    cube = _demo.discover_cube(args.cube)
    fmt = cube["format"]
    snapshot_date = cube["snapshot_date"]
    print("=" * 60)
    print(f"Occupation snapshot: {cube['name']} ({snapshot_date}, format={fmt})")
    print("=" * 60)

    if fmt == "comma":
        # Sep 2024: the DTocc.txt dimension file sits next to the fact file.
        fact = cube["fact_files"][0]
        dtocc = fact.parent / "DTocc.txt"
        if not dtocc.is_file():
            raise SystemExit(f"DTocc.txt not found next to {fact}")
        counts, titles, total = process_comma(fact, dtocc)
    elif fmt in ("fwd_record", "pipe"):
        # FWD (May 2026) inline titles. The 202503 "pipe" cube would also work
        # here IF it carried occupational_series_code; it does not, so only the
        # FWD record format is expected in practice.
        counts, titles, total = process_fwd(cube["fact_files"])
    else:
        raise SystemExit(f"Unsupported cube format: {fmt}")

    occupations = {}
    for occ, c in counts.items():
        info = titles.get(occ, {"title": f"Unknown ({occ})", "family": "", "category": ""})
        occupations[occ] = {
            "title": info["title"],
            "family": info["family"],
            "category": info["category"],
            "count": c,
        }

    out = {
        "version": "1.0.0",
        "created": datetime.now().isoformat(),
        "source": cube["release_label"],
        "snapshot_date": snapshot_date,
        "scope": "all_agencies",
        "total_employees": total,
        "unique_occupations": len(occupations),
        "occupations": occupations,
    }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")

    print(f"\nWrote {args.out}")
    print(f"  {total:,} employees, {len(occupations)} unique occupations")
    # Eyeball the 0610 NURSE line as a sanity anchor.
    nurse = occupations.get("0610")
    if nurse:
        print(f"  0610 {nurse['title']}: {nurse['count']:,}")


if __name__ == "__main__":
    main()
