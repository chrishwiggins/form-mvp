#!/usr/bin/env python3
"""Capture the government's contractor UEI parent/child DAG for FORM's agencies.

Replaces the old 0.8-similarity fuzzy name merge with USASpending's OWN
SAM.gov-sourced child-UEI -> parent-UEI edge. The edge is the
`recipient_parent_uei` (USASpending "UltimateParentUEI") column in the
Custom Award Data bulk download; it is a government-supplied fact, 100%
populated in probes, not our inference.

For each of the 15 tracked agencies x FY2024/FY2025 (contracts only, award
types A-D), this:
  1. POSTs /bulk_download/awards/ and polls /download/status,
  2. downloads the zip, keeps the raw zip in ../raw-data/data/raw/uei_dag/
     (don't-delete-raw rule), reads the Contracts CSV,
  3. unions recipient_uei -> recipient_parent_uei edges + a {uei: name} dict,
  4. resolves each distinct parent UEI to its -P recipient_id (for profile
     links) via /recipient/ keyword search, cached.

Output: data/contractor_parent_dag.json
  {source, generated, regenerate, edges{child_uei:parent_uei},
   names{uei:name}, parent_ids{parent_uei:recipient_id}}

Scope is FORM's 15 agencies, NOT the full 18.29M federal registry (that is
not cheaply/replicably capturable; see [internal note, not in this copy]).

Usage: uv run python3 src/build_contractor_parent_dag.py
       uv run python3 src/build_contractor_parent_dag.py --agency education  # one agency, both FYs
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import sys
import time
import zipfile
from datetime import datetime
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

sys.stdout.reconfigure(line_buffering=True)

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "data" / "contractor_parent_dag.json"
RAW_DIR = ROOT.parent / "raw-data" / "data" / "raw" / "uei_dag"

API = "https://api.usaspending.gov/api/v2"

# Toptier names must match USASpending exactly. USAID is "Agency for
# International Development" (not "U.S. ...") - the wrong name silently
# returned zero rows for months (DATA.61).
AGENCIES = {
    "state": "Department of State",
    "va": "Department of Veterans Affairs",
    "doj": "Department of Justice",
    "ag": "Department of Agriculture",
    "commerce": "Department of Commerce",
    "hhs": "Department of Health and Human Services",
    "education": "Department of Education",
    "dhs": "Department of Homeland Security",
    "defense": "Department of Defense",
    "treasury": "Department of the Treasury",
    "labor": "Department of Labor",
    "energy": "Department of Energy",
    "transportation": "Department of Transportation",
    "hud": "Department of Housing and Urban Development",
    "usaid": "Agency for International Development",
}
# B6 ([internal note, not in this copy]): the other 9 CFO Act agencies, by USASpending's own
# toptier name from the canonical file. setdefault leaves the 15 above untouched.
sys.path.insert(0, str(ROOT / "scripts"))
import cfo_act  # noqa: E402

for _a in cfo_act.load():
    AGENCIES.setdefault(_a["key"], _a["usaspending_name"])
FYS = [2024, 2025]
AWARD_TYPES = ["A", "B", "C", "D"]


def post(url, payload, timeout=120):
    req = Request(url, data=json.dumps(payload).encode(),
                  headers={"Content-Type": "application/json", "User-Agent": "uei-dag/1.0"})
    return json.loads(urlopen(req, timeout=timeout).read())


def get(url, timeout=120):
    return json.loads(urlopen(Request(url, headers={"User-Agent": "uei-dag/1.0"}), timeout=timeout).read())


def download_bulk(agency_name, fy):
    """Kick off + poll + download one agency-year bulk contracts file. Returns raw zip bytes."""
    payload = {
        "filters": {
            "prime_award_types": AWARD_TYPES,
            "date_type": "action_date",
            "date_range": {"start_date": f"{fy - 1}-10-01", "end_date": f"{fy}-09-30"},
            "agencies": [{"type": "awarding", "tier": "toptier", "name": agency_name}],
        },
        "columns": [],
        "file_format": "csv",
    }
    # B6: retry the submission; a DNS blip (Errno 8) killed one run at this call.
    for attempt in range(1, 4):
        try:
            r = post(f"{API}/bulk_download/awards/", payload)
            break
        except (HTTPError, URLError, TimeoutError) as e:
            if attempt == 3:
                raise
            print(f"    bulk submit attempt {attempt} failed ({e}); retrying in 60s")
            time.sleep(60)
    status_url = r.get("status_url")
    file_url = r.get("file_url")
    file_name = r.get("file_name", "")
    # The status endpoint can 404 briefly right after submission (the job is
    # not yet registered) and can blip mid-run; tolerate transient 404/5xx
    # rather than aborting the whole 30-agency-year run. Poll by file_name,
    # which is the documented stable key.
    status_by_name = f"{API}/download/status?file_name={file_name}" if file_name else status_url
    time.sleep(5)
    consecutive_errors = 0
    for _ in range(320):  # up to ~80 min; defense's server-side generation is slow
        try:
            st = get(status_by_name)
            consecutive_errors = 0
        except (HTTPError, URLError) as e:
            consecutive_errors += 1
            if consecutive_errors >= 8:
                raise RuntimeError(f"status endpoint kept failing for {agency_name} FY{fy}: {e}")
            time.sleep(15)
            continue
        state = st.get("status")
        if state == "finished":
            file_url = st.get("file_url", file_url)
            break
        if state == "failed":
            raise RuntimeError(f"bulk download failed for {agency_name} FY{fy}: {st}")
        time.sleep(15)
    else:
        raise TimeoutError(f"bulk download never finished for {agency_name} FY{fy}")
    # Big agencies (defense) produce ~1GB zips; the download itself takes ~60s
    # but give generous headroom. The bottleneck was never generation (defense
    # job finishes in ~1s); keep this timeout well above the transfer time.
    return urlopen(Request(file_url, headers={"User-Agent": "uei-dag/1.0"}), timeout=900).read()


def _keep_name(names, name_dates, uei, name, action_date):
    """Record `name` for `uei`, letting the most recent action_date win.

    The bulk CSV's recipient_parent_name is a per-award snapshot of the SAM.gov
    parent name AT AWARD TIME, so one parent UEI carries several names across
    rows. First-seen used to win, and because FY2024 zips are read first a stale
    snapshot stuck: parent UEI FAZSFFE6CST9 is "WICO LIMITED" on FY2024 rows and
    "GENERAL DYNAMICS CORP" on FY2025 rows (NEXT item 106, 2026-10-04). With
    `name_dates` given, the newest row's name wins. The display path also prefers
    data/contractor_parent_names.json (USASpending's own name for the UEI) over
    whatever this map holds; see [internal script, not in this copy].
    """
    if name_dates is None:
        names.setdefault(uei, name)
        return
    if uei not in names or (action_date or "") >= name_dates.get(uei, ""):
        names[uei] = name
        name_dates[uei] = action_date or ""


def edges_from_zip(raw_bytes, edges, names, name_dates=None):
    """Read the Contracts CSV inside the zip, union child->parent edges + names.

    names: newest-action_date name per UEI when `name_dates` (a dict, shared
    across calls) is passed; first-seen otherwise (legacy callers).
    """
    rows = 0
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as z:
        csv_names = [n for n in z.namelist() if n.lower().endswith(".csv") and "contract" in n.lower()]
        for name in csv_names:
            with z.open(name) as fh:
                reader = csv.DictReader(io.TextIOWrapper(fh, encoding="utf-8", errors="replace"))
                for row in reader:
                    rows += 1
                    cu = (row.get("recipient_uei") or "").strip()
                    pu = (row.get("recipient_parent_uei") or "").strip()
                    cn = (row.get("recipient_name") or "").strip()
                    pn = (row.get("recipient_parent_name") or "").strip()
                    ad = (row.get("action_date") or "").strip()
                    if cu:
                        if pu:
                            edges[cu] = pu  # child -> ultimate parent (government-supplied)
                        else:
                            edges.setdefault(cu, cu)  # no parent: self-parent (R leaf)
                        if cn:
                            _keep_name(names, name_dates, cu, cn, ad)
                    if pu and pn:
                        _keep_name(names, name_dates, pu, pn, ad)
    return rows


def resolve_parent_ids(parent_ueis):
    """Map each parent UEI to its -P recipient_id for profile links."""
    ids = {}
    for i, uei in enumerate(sorted(parent_ueis), 1):
        try:
            # children endpoint detail is keyed by UEI; the recipient search gives the id.
            r = post(f"{API}/recipient/", {"search_text": uei, "limit": 5, "award_type": "all"})
            # prefer an exact-UEI match at parent level, else any exact-UEI match
            cand = [x for x in r.get("results", []) if x.get("uei") == uei]
            p = next((x for x in cand if x.get("recipient_level") == "P"), None) or (cand[0] if cand else None)
            if p and p.get("id"):
                ids[uei] = p["id"]
        except (HTTPError, URLError, TimeoutError):
            pass
        if i % 200 == 0:
            print(f"    resolved {i}/{len(parent_ueis)} parent ids")
        time.sleep(0.2)  # be gentle
    return ids


def merge_into_existing(new_edges, new_names, agency):
    """Union one agency's edges + names into data/contractor_parent_dag.json.

    Existing entries win: a child UEI already in the DAG keeps its parent (a
    disagreement is counted and reported, never applied), names use setdefault,
    and parent_ids / prime_closure are carried over untouched. The agency key is
    appended to `agencies_included` so the file says which agencies it covers.
    """
    dag = json.loads(OUTPUT.read_text())
    edges, names = dag["edges"], dag.setdefault("names", {})
    added = conflicts = same = 0
    for c, p in new_edges.items():
        old = edges.get(c)
        if old is None:
            edges[c] = p
            added += 1
        elif old == p:
            same += 1
        else:
            conflicts += 1
    names_added = 0
    for k, v in new_names.items():
        if k not in names:
            names[k] = v
            names_added += 1
    inc = dag.setdefault("agencies_included", list(AGENCIES)[:15])
    if agency and agency not in inc:
        inc.append(agency)
    dag["source"] = (
        "USASpending Custom Award Data bulk download, recipient_parent_uei "
        "(SAM.gov UltimateParentUEI), FY2024+FY2025 prime contracts (award types "
        "A-D), for the agencies in agencies_included (the original 15, then the "
        "other CFO Act agencies added one at a time in B6 with "
        "--merge-into-existing). Government-supplied child->parent edge, not "
        "inferred. Scope is FORM's tracked agencies, not the full federal "
        "recipient registry."
    )
    counts = dag.setdefault("counts", {})
    counts["child_ueis"] = len(edges)
    counts["distinct_parents"] = len(set(edges.values()))
    counts["names"] = len(names)
    OUTPUT.write_text(json.dumps(dag, separators=(",", ":")) + "\n")
    print(
        f"merged {agency}: +{added:,} new child edges, {same:,} already present, "
        f"{conflicts:,} conflicting (kept existing), +{names_added:,} names; "
        f"DAG now {len(edges):,} child UEIs, {counts['distinct_parents']:,} parents"
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--agency", help="single agency key (both FYs); default all 15")
    ap.add_argument("--skip-parent-ids", action="store_true",
                    help="skip the parent-id resolution pass (edges + names only)")
    ap.add_argument("--merge-edges", action="append", default=[],
                    help="path to a {edges,names} JSON to union in (e.g. defense FY2025, "
                         "which was fetched via quarterly bisection, not a single bulk zip)")
    ap.add_argument("--skip-agency-year", action="append", default=[],
                    help="skip a 'key:fy' whose data is supplied via --merge-edges "
                         "(e.g. defense:2025, whose full-year bulk job fails server-side)")
    ap.add_argument("--merge-into-existing", action="store_true",
                    help="B6: union this run's edges into the existing DAG instead of "
                         "rewriting it. Existing edges, names, parent_ids and prime_closure "
                         "are kept exactly (an existing child edge always wins over a new "
                         "one, and conflicts are counted), so agencies already rolled up "
                         "do not change. Use with --agency and --skip-parent-ids.")
    args = ap.parse_args()

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    agencies = {args.agency: AGENCIES[args.agency]} if args.agency else AGENCIES
    skip = set(args.skip_agency_year)

    # Resumable: an agency-year whose raw zip is already on disk is re-read,
    # not re-downloaded. Defense's server-side bulk generation is slow enough
    # to exceed the poll window, so losing 16 completed agency-years on one
    # timeout was wasteful; keep the raw archive as the resume checkpoint.
    edges, names = {}, {}
    name_dates = {}  # newest action_date per named UEI (item 106)

    # Merge externally-fetched edge sets first (e.g. defense FY2025, gathered
    # by quarterly bisection because its full-year bulk job fails server-side).
    for mpath in args.merge_edges:
        m = json.loads(Path(mpath).read_text())
        edges.update(m.get("edges", {}))
        for k, v in m.get("names", {}).items():
            names.setdefault(k, v)
        print(f"[merged {Path(mpath).name}] {len(m.get('edges', {})):,} edges; running totals: "
              f"{len(edges):,} child UEIs, {len(names):,} names")

    for key, name in agencies.items():
        for fy in FYS:
            if f"{key}:{fy}" in skip:
                print(f"[{key} FY{fy}] skipped (supplied via --merge-edges)")
                continue
            zpath = RAW_DIR / f"{key}_fy{fy}_contracts.zip"
            if zpath.exists() and zpath.stat().st_size > 0:
                raw = zpath.read_bytes()
                n = edges_from_zip(raw, edges, names, name_dates)
                print(f"[{key} FY{fy}] (cached zip) {n:,} award rows; running totals: "
                      f"{len(edges):,} child UEIs, {len(names):,} names")
                continue
            print(f"[{key} FY{fy}] requesting bulk contracts download...")
            raw = download_bulk(name, fy)
            zpath.write_bytes(raw)
            n = edges_from_zip(raw, edges, names, name_dates)
            print(f"[{key} FY{fy}] {n:,} award rows; running totals: "
                  f"{len(edges):,} child UEIs, {len(names):,} names")

    if args.merge_into_existing:
        merge_into_existing(edges, names, args.agency)
        return

    parent_ueis = set(edges.values())
    print(f"\nDAG: {len(edges):,} child UEIs -> {len(parent_ueis):,} distinct parents")

    parent_ids = {}
    if not args.skip_parent_ids:
        print("resolving parent UEIs to -P recipient ids (for profile links)...")
        parent_ids = resolve_parent_ids(parent_ueis)
        print(f"  resolved {len(parent_ids):,}/{len(parent_ueis):,} parent ids")

    out = {
        "source": (
            "USASpending Custom Award Data bulk download, recipient_parent_uei "
            "(SAM.gov UltimateParentUEI), FY2024+FY2025 prime contracts (award "
            "types A-D), 15 tracked agencies. Government-supplied child->parent "
            "edge, not inferred. Scope is FORM's tracked agencies, not the full "
            "federal recipient registry."
        ),
        "generated": datetime.now().isoformat(),
        "regenerate": "uv run python3 src/build_contractor_parent_dag.py",
        "counts": {
            "child_ueis": len(edges),
            "distinct_parents": len(parent_ueis),
            "parent_ids_resolved": len(parent_ids),
            "names": len(names),
        },
        "edges": edges,
        "names": names,
        "parent_ids": parent_ids,
    }
    OUTPUT.write_text(json.dumps(out) + "\n")
    print(f"\nWrote {OUTPUT}")
    print(f"  {len(edges):,} edges, {len(parent_ueis):,} parents, "
          f"{len(parent_ids):,} parent ids, {len(names):,} names")


if __name__ == "__main__":
    main()
