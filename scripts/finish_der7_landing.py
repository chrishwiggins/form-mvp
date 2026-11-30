#!/usr/bin/env python3
"""DER.7 landing pass: restore this repository universes, regenerate dedup variants.

The fetch script writes the project's proprietary data repository full files but truncates this repository's plain
copy to a 200-row fallback for large datasets. Prior this repository plain files held
larger universes (e.g. 3,000-row fy2024 files), and prod loads dedup variants
derived from them, so shipping the 200-row fallbacks would shrink prod data.

This pass, for every data/contractors/{agency}_contractors_fy{y}.json:
  1. Reads the PRIOR row count from git HEAD (the pre-refetch universe size).
  2. Rebuilds the plain file as the top-K slice (by amount) of the project's proprietary data repository
     full file, K = max(prior rows, 200), now carrying entity keys.
  3. Rebuilds {agency}_contractors_fy{y}_full.json where one existed at HEAD
     (state precedent) as the COMPLETE keyed dataset.
  4. Regenerates all three dedup variants for every touched file.
  5. Reports uei coverage; exits nonzero if any rebuilt file has <50%
     coverage (the API returns uei natively, so low coverage means a bug).

Usage: uv run python3 scripts/finish_der7_landing.py
       uv run python3 scripts/finish_der7_landing.py --agency gsa   # B6: one agency only

--agency (repeatable) rebuilds only that agency's files and leaves every other
agency's plain and dedup files untouched. B6 used it to add the 9 missing CFO
Act agencies one at a time without regenerating the 15 already on prod.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).parent.parent.absolute()
SRC_DIR = ROOT / "data" / "contractors"
DAT_DIR = ROOT.parent / "proprietary-data" / "contractors"
BACKFILL = ROOT / "data" / "contractor_uei_backfill.json"

sys.path.insert(0, str(ROOT / "scripts"))
from dedup_contractors import VARIANTS, _dedup_path, load_dag, process_file  # noqa: E402


def load_backfill():
    """name -> {uei, recipient_id} crosswalk from
    scripts/backfill_contractor_ueis.py. Applied to no-uei rows before slicing so
    high-dollar rows that arrived without an entity key become keyable and the
    DAG rollup + family-tree pages work on them. Empty if the crosswalk is absent."""
    if not BACKFILL.exists():
        return {}
    return json.loads(BACKFILL.read_text()).get("by_name", {})


def apply_backfill(rows, crosswalk):
    """Fill uei/recipient_id on rows whose name is in the crosswalk and that
    currently have no uei. Returns the count filled. Exact-name keyed (the
    crosswalk was built exact-name-only), so this never overwrites an existing
    uei and never guesses."""
    filled = 0
    for r in rows:
        if r.get("uei"):
            continue
        hit = crosswalk.get(r.get("name"))
        if hit and hit.get("uei"):
            r["uei"] = hit["uei"]
            if hit.get("recipient_id"):
                r["recipient_id"] = hit["recipient_id"]
            filled += 1
    return filled


def head_row_count(rel_path):
    try:
        blob = subprocess.run(
            ["git", "show", f"HEAD:{rel_path}"],
            capture_output=True, cwd=ROOT, check=True,
        ).stdout
        d = json.loads(blob)
        return len(d.get("contractors", []))
    except (subprocess.CalledProcessError, ValueError):
        return None  # new file, no prior universe


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--agency", action="append", default=[],
                    help="only rebuild this agency key (repeatable); default all")
    ap.add_argument("--oct-jun-only", action="store_true",
                    help="rebuild only the October to June files; leave whole-year files alone")
    args = ap.parse_args()
    only = set(args.agency)
    rebuilt = []
    failures = []
    crosswalk = load_backfill()
    backfilled_total = 0
    # REL.tgD.2: the October to June files for FY2025 and FY2026 run through the
    # same slicing and rollup as the whole-year files.
    whole_year = [] if args.oct_jun_only else list(DAT_DIR.glob("*_contractors_fy202[45].json"))
    oct_jun = list(DAT_DIR.glob("*_contractors_fy202[56]_oct_jun.json"))
    for dat_file in sorted(whole_year + oct_jun):
        full = json.loads(dat_file.read_text())
        if only and dat_file.name.split("_contractors_fy")[0] not in only:
            continue
        rows = full.get("contractors", [])
        if not rows or not any(r.get("uei") for r in rows):
            continue  # not refetched with keys yet; leave its src files alone

        # Backfill missing UEIs from the crosswalk before slicing/dedup, so
        # high-dollar no-uei rows (Lockheed, Boeing, ...) become keyable and roll
        # up. Mutates `rows` in place (full["contractors"] is the same list).
        if crosswalk:
            backfilled_total += apply_backfill(rows, crosswalk)

        name = dat_file.name
        src_plain = SRC_DIR / name
        rel = f"data/contractors/{name}"
        prior = head_row_count(rel)
        # Depth cap. Both FY2024 and FY2025 slice to the SAME K so the two years
        # are symmetric (technical lead, 2026-07-22). The old rule `max(prior, 200)` pinned
        # each file to its established size, which left FY2025 at ~196 rows
        # (a shallow snapshot) while FY2024 was ~3,000 -> FY2025-only companies
        # were mostly missing and sorting by FY2024 buried the few that loaded.
        # DISPLAY_K matches FY2024's depth without exploding to the full raw set
        # (Defense FY2025 raw is 29K rows = ~1,450 pages; that weight is not worth
        # it for the table -- the full data stays in the project's proprietary data repository and the family-tree
        # pages / CSV export cover the tail). prior is still honored if it was
        # already larger, so no agency ever shrinks on a rebuild.
        DISPLAY_K = 3000
        k = max(prior or 0, DISPLAY_K)

        sliced = dict(full)
        sliced["contractors"] = rows[:k]
        sliced["totalResults"] = len(sliced["contractors"])
        if len(rows) > k:
            sliced["note"] = (
                f"Top {k} of {len(rows)} contractors by amount. "
                f"Full dataset in the project's private data repository."
            )
        src_plain.write_text(json.dumps(sliced, indent=2) + "\n")
        rebuilt.append(src_plain)

        full_name = name.replace(".json", "_full.json")
        if (SRC_DIR / full_name).exists() or head_row_count(f"data/contractors/{full_name}"):
            (SRC_DIR / full_name).write_text(json.dumps(full, indent=2) + "\n")
            rebuilt.append(SRC_DIR / full_name)

    dag = load_dag()  # government parent/child UEI DAG for match="parent"
    for path in rebuilt:
        for spec in VARIANTS.values():
            process_file(str(path), write=True, suffix_name=spec["suffix"],
                         match=spec["match"], sums=spec["sums"],
                         dag=dag if spec["match"] == "parent" else None)

    if crosswalk:
        print(f"Applied UEI backfill crosswalk ({len(crosswalk)} names): filled {backfilled_total} no-uei rows.")
    print(f"Rebuilt {len(rebuilt)} base files (+3 dedup variants each):")
    for path in rebuilt:
        d = json.loads(path.read_text())
        rows = d.get("contractors", d if isinstance(d, list) else [])
        n = len(rows)
        w = sum(1 for r in rows if r.get("uei"))
        pct = 100 * w / n if n else 0
        flag = ""
        if pct < 50:
            failures.append(path.name)
            flag = "  <-- LOW COVERAGE"
        print(f"  {path.name}: {n} rows, uei {pct:.1f}%{flag}")

    if failures:
        raise SystemExit(f"UEI coverage under 50% in: {failures}")


if __name__ == "__main__":
    main()
