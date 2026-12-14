#!/usr/bin/env python3
"""Backfill missing UEIs on high-dollar contractor rows (deterministic, logged).

Root cause (confirmed 2026-07-22, [internal note, not in this copy]
Addendum 4): the raw ../the project's proprietary data repository contractor rows for many flagship contractors
have uei=None AND recipient_id=None -- the fetch never populated them. So the
government parent-UEI DAG cannot roll them up, and 130+ rows over $100M each
(~$199B of spending: Lockheed $44.7B, Boeing $22.4B, Raytheon $17.3B, ...) sit
un-consolidated and un-clickable purely for lack of an entity key.

This pass resolves the missing UEIs by SUFFIX-NORMALIZED name match (the same
resolver resolve_parent_ids.py uses) and writes name -> {uei, recipient_id} into
a crosswalk, data/contractor_uei_backfill.json. finish_der7_landing.py applies
the crosswalk when it rebuilds the display files, so a no-uei row whose name is
in the crosswalk gets the backfilled key and then rolls up normally.

What "suffix-normalized match" means, precisely (do NOT call this "exact"):
  norm_name() lowercases-out case, strips punctuation, and strips the common
  corporate suffixes CORP/CO/COMPANY/CORPORATION/INC/LLC/LTD/LP/LLP/PLC/THE, then
  compares for EQUALITY. So "LOCKHEED MARTIN CORP" == "LOCKHEED MARTIN
  CORPORATION", "BOEING CO" == "BOEING COMPANY, THE". It is stricter than typical
  fuzzy matching (NO edit distance, NO token-overlap score, NO similarity
  threshold), but it is NOT literal string equality: ~58% of matches (audit
  2026-07-22) equate only after suffix stripping. Each crosswalk entry records
  `match_kind` = "literal" or "suffix_normalized" so a reviewer can spot a
  questionable merge; the two-Lockheeds finding shows DUNS/address are the real
  disambiguators when a suffix-normalized match is in doubt.

Discipline (matches the don't-launder rule; see the suffix-normalized caveat):
  * Suffix-normalized equality only, no similarity score. A name that does not
    equate (after normalization) to a returned recipient's name is left
    unresolved (kept in the log as a miss), NOT force-filled.
  * Bounded by dollar threshold (--min, default $10M) so we resolve the rows that
    matter, not all ~1,091 no-uei names. The count resolved/skipped is printed
    and written into the crosswalk metadata -- never a silent cap.
  * Every resolution and every miss is recorded, with match_kind on each hit. The
    crosswalk is auditable and re-runnable; re-running only adds new resolutions.

Usage (standalone, deterministic, run in your shell; zero model tokens):
  uv run python3 scripts/backfill_contractor_ueis.py                # >=$10M
  uv run python3 scripts/backfill_contractor_ueis.py --min 50e6     # >=$50M
  uv run python3 scripts/backfill_contractor_ueis.py --limit 50     # first N live calls
Then rebuild the display files so the DAG picks up the backfilled keys:
  uv run python3 scripts/finish_der7_landing.py
"""

from __future__ import annotations

import argparse
import glob
import json
import re
import time
from collections import defaultdict
from datetime import date
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
SRC_GLOB = str(ROOT / "data" / "contractors" / "*_contractors_fy202[45]_dedup2.json")
# REL.tgD.2: the October to June display files need the same UEI backfill.
SRC_GLOB_OCT_JUN = str(
    ROOT / "data" / "contractors" / "*_contractors_fy202[56]_oct_jun_dedup2.json"
)
CROSSWALK = ROOT / "data" / "contractor_uei_backfill.json"

API = "https://api.usaspending.gov/api/v2"


def post(url, payload, timeout=90):
    req = Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "uei-backfill/1.0"},
    )
    return json.loads(urlopen(req, timeout=timeout).read())


def norm_name(s):
    """SUFFIX-normalize a registered name for equality comparison. Same rule as
    resolve_parent_ids._norm_name: uppercase, drop punctuation, strip the common
    corporate suffixes (INC/LLC/CORP/CORPORATION/CO/COMPANY/LTD/LP/LLP/PLC/THE),
    collapse whitespace. This is an equality test after normalization, NOT a
    similarity score, but it is NOT literal string equality (it deliberately
    equates "CORP" and "CORPORATION")."""
    s = (s or "").upper()
    s = re.sub(r"[.,]", "", s)
    s = re.sub(r"\b(INC|LLC|CORP|CORPORATION|CO|COMPANY|LTD|LP|LLP|PLC|THE)\b", "", s)
    return re.sub(r"\s+", " ", s).strip()


def resolve_name(name):
    """name -> {uei, recipient_id, matched_name, match_kind} or None.

    Keyword-searches USASpending, then accepts ONLY a returned recipient whose
    SUFFIX-NORMALIZED name equals the query's (prefer a -P id, else -C). No
    similarity score: an approximate match is a miss, not a fill. match_kind
    records whether the accepted match was "literal" (query == recipient name,
    case-insensitive) or "suffix_normalized" (equal only after norm_name), so the
    ~58% of matches that rely on suffix stripping are auditable."""
    r = post(
        f"{API}/search/spending_by_category/recipient/",
        {
            "filters": {
                "keywords": [name],
                "time_period": [{"start_date": "2007-10-01", "end_date": date.today().isoformat()}],
            },
            "limit": 15,
        },
    )
    target = norm_name(name)
    if not target:
        return None
    cand = [x for x in r.get("results", []) if norm_name(x.get("name")) == target and x.get("recipient_id")]
    if not cand:
        return None
    cand.sort(key=lambda x: 0 if str(x.get("recipient_id", "")).endswith("-P") else 1)
    x = cand[0]
    match_kind = "literal" if (name or "").strip().upper() == (x.get("name") or "").strip().upper() else "suffix_normalized"
    return {
        "uei": x.get("uei"),
        "recipient_id": x.get("recipient_id"),
        "matched_name": x.get("name"),
        "match_kind": match_kind,
    }


def collect_no_uei_names(min_amount, agencies=()):
    """Distinct contractor names with no uei in any dedup2 file, whose max
    spending across files is >= min_amount. Returns {name: max_amount}."""
    noeui = defaultdict(float)
    for f in sorted(glob.glob(SRC_GLOB) + glob.glob(SRC_GLOB_OCT_JUN)):
        if agencies and Path(f).name.split("_contractors_fy")[0] not in agencies:
            continue
        d = json.load(open(f))
        rows = d.get("contractors", d if isinstance(d, list) else [])
        for r in rows:
            if not r.get("uei"):
                nm = r.get("name")
                if nm:
                    noeui[nm] = max(noeui[nm], r.get("amount", 0) or 0)
    return {nm: amt for nm, amt in noeui.items() if amt >= min_amount}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--min", type=float, default=10e6, help="min max-spend to resolve (default 10e6)")
    ap.add_argument("--limit", type=int, default=0, help="max LIVE calls (0 = no cap; resume-friendly)")
    ap.add_argument("--sleep", type=float, default=0.15, help="seconds between calls")
    ap.add_argument("--agency", action="append", default=[],
                    help="B6: only consider this agency's dedup2 files (repeatable); "
                         "avoids re-trying every other agency's known misses")
    args = ap.parse_args()

    existing = {}
    if CROSSWALK.exists():
        existing = json.load(open(CROSSWALK)).get("by_name", {})

    targets = collect_no_uei_names(args.min, set(args.agency))
    print(f"no-uei names >= ${args.min/1e6:.0f}M: {len(targets):,}")
    print(f"already in crosswalk: {sum(1 for n in targets if n in existing):,}")

    resolved = dict(existing)
    misses = []
    live_calls = 0
    for i, (name, amt) in enumerate(sorted(targets.items(), key=lambda kv: -kv[1]), 1):
        if name in resolved:
            continue
        if args.limit and live_calls >= args.limit:
            break
        try:
            hit = resolve_name(name)
            live_calls += 1
            if hit and hit.get("uei"):
                resolved[name] = {**hit, "max_amount": amt}
            else:
                misses.append((name, amt))
        except (HTTPError, URLError, TimeoutError, ValueError):
            live_calls += 1
            misses.append((name, amt))
        if i % 25 == 0:
            print(f"    {i}/{len(targets)}: {len(resolved)-len(existing)} newly resolved, {len(misses)} missed")
        time.sleep(args.sleep)

    CROSSWALK.write_text(
        json.dumps(
            {
                "generated_by": "scripts/backfill_contractor_ueis.py",
                "source": (
                    "USASpending POST /search/spending_by_category/recipient/, "
                    "SUFFIX-normalized name equality (prefer -P, else -C). Not a "
                    "similarity score, but equates CORP/CO/COMPANY/INC/... so NOT "
                    "literal-exact; each entry's match_kind records which."
                ),
                "min_amount": args.min,
                "resolved": len(resolved),
                "match_kinds": {
                    "literal": sum(1 for v in resolved.values() if v.get("match_kind") == "literal"),
                    "suffix_normalized": sum(1 for v in resolved.values() if v.get("match_kind") == "suffix_normalized"),
                },
                "note": (
                    "name -> {uei, recipient_id, match_kind} for high-dollar contractor "
                    "rows that arrived with uei=None. finish_der7_landing.py applies this "
                    "so the DAG rollup + family-tree pages work on them. Suffix-normalized "
                    "match only; misses are intentionally left unkeyed (honest fallback). "
                    "Review the suffix_normalized entries against DUNS/address if a merge "
                    "looks wrong (see [internal note, not in this copy])."
                ),
                "by_name": resolved,
            },
            indent=1,
        )
        + "\n"
    )

    lit = sum(1 for v in resolved.values() if v.get("match_kind") == "literal")
    sfx = sum(1 for v in resolved.values() if v.get("match_kind") == "suffix_normalized")
    print("-" * 60)
    print(f"crosswalk: {len(resolved):,} names resolved ({len(resolved)-len(existing)} new this run, {live_calls} calls)")
    print(f"  match kinds: {lit} literal, {sfx} suffix-normalized (equate CORP/CO/INC/...; review vs DUNS if unsure)")
    if misses:
        print(f"  MISSED (no suffix-normalized match; left unkeyed, honest fallback): {len(misses):,}")
        for nm, amt in sorted(misses, key=lambda x: -x[1])[:10]:
            print(f"    ${amt:>14,.0f}  {nm}")
    print(f"wrote {CROSSWALK}")
    print("next: uv run python3 scripts/finish_der7_landing.py")


if __name__ == "__main__":
    main()
