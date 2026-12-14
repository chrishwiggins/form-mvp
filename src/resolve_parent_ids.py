#!/usr/bin/env python3
"""Resolve parent-UEI -> USASpending -P recipient_id, writing it into the DAG.

Standalone, deterministic, NO LLM in the loop. Run it in your own shell; it
does plain HTTP to USASpending and never spends model tokens. This is the
"item 1" (parent-id resolution) step for the government UEI parent/child DAG
([internal note, not in this copy]), split out of build_contractor_parent_dag.py so it can be
re-run cheaply without the 30-agency bulk-download phase.

Two sources of parent -> recipient_id, cheapest first:

  1. LOCAL (free, no HTTP): data/contractor_recipients.json already maps
     ~4,166 UEIs -> {id, name}, harvested natively from spending_by_category
     (no API calls). Every parent UEI present there is resolved for free.
  2. LIVE (one HTTP GET each): for parents NOT in that map, POST /recipient/
     {search_text: uei, ...} and take the recipient_level=="P" (else exact-UEI)
     result's id. Same call build_contractor_parent_dag.py uses. Verified:
       GET /api/v2/recipient/<uei>/          -> 400   (UEI is not the key)
       .../recipient/<recipient_id>/         -> 200   (the -P/-C hash is)

Scope, so you don't pay for 99K parents you never display:
  --scope visible  (default): only parents that appear in the TOP-<head> rows of
                   the *_dedup2 files (what a user actually sees before scrolling
                   or searching). ~2,561 parents; ~1,268 already local, so
                   ~1,293 live calls.
  --scope surfaced: every parent that appears in ANY _dedup2 row (~26K).
  --scope all:      every parent in the DAG (~99K). Expensive; usually pointless.

Caps and honesty:
  --limit N   stop after N LIVE calls (resume-friendly; already-resolved parents
              are skipped on a re-run, so you can chip away across sessions).
  The tail left unresolved is INTENTIONAL: those rows keep contractorLink()'s
  honest UEI-search fallback. The script LOGS how many it skipped -- never a
  silent truncation.

Usage:
  uv run python3 src/resolve_parent_ids.py                 # visible scope, local + live
  uv run python3 src/resolve_parent_ids.py --local-only    # zero HTTP; free tier only
  uv run python3 src/resolve_parent_ids.py --scope surfaced --limit 500
  uv run python3 src/resolve_parent_ids.py --primes        # also collapse big-prime families (item 3)

Re-derive display files afterward:
  uv run python3 scripts/finish_der7_landing.py
  uv run python3 scripts/build_contractor_scatter.py
"""

from __future__ import annotations

import argparse
import glob
import json
import re
import time
from datetime import date
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
DAG_PATH = ROOT / "data" / "contractor_parent_dag.json"
RECIPIENTS_PATH = ROOT / "data" / "contractor_recipients.json"
DEDUP2_GLOB = str(ROOT / "data" / "contractors" / "*_dedup2.json")

API = "https://api.usaspending.gov/api/v2"
# Head length that counts as "visible" per dedup2 file (matches the page's
# initial render before the user paginates/searches).
VISIBLE_HEAD = 200


def post(url, payload, timeout=120):
    req = Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "uei-dag/1.0"},
    )
    return json.loads(urlopen(req, timeout=timeout).read())


def load_json(path):
    with open(path) as f:
        return json.load(f)


def parents_in_scope(dag, scope, agencies=()):
    """Return the set of distinct parent UEIs to resolve for the given scope.
    agencies (B6): when given, only those agencies' dedup2 files count."""
    edges = dag["edges"]
    if scope == "all":
        return set(edges.values())

    parents = set()
    for f in sorted(glob.glob(DEDUP2_GLOB)):
        if agencies and Path(f).name.split("_contractors_fy")[0] not in agencies:
            continue
        d = load_json(f)
        rows = d.get("contractors", d if isinstance(d, list) else [])
        head = rows[:VISIBLE_HEAD] if scope == "visible" else rows
        for r in head:
            u = r.get("uei")
            if u:
                parents.add(edges.get(u, u))
    return parents


def _norm_name(s):
    """SUFFIX-normalize a registered name for equality comparison: uppercase, drop
    punctuation and common corporate suffixes, collapse whitespace. Deliberately
    conservative -- this is an equality test after normalization, NOT a similarity
    score, but it is NOT literal-exact (it equates CORP/CO/COMPANY/INC/...), so
    over-stripping would create false matches. Matches the dry-run logic that
    measured a 64% tail-recovery rate (2026-07-22)."""
    s = (s or "").upper()
    s = re.sub(r"[.,]", "", s)
    s = re.sub(r"\b(INC|LLC|CORP|CORPORATION|CO|COMPANY|LTD|LP|LLP|PLC|THE)\b", "", s)
    return re.sub(r"\s+", " ", s).strip()


def resolve_live(uei, stored_name=None):
    """One USASpending lookup parent-key -> recipient_id. Returns an id or None.

    IMPORTANT API TRAP (verified 2026-07-22, cost 1,292 wasted calls to learn):
    POST /recipient/ {search_text: UEI} does NOT filter by UEI. It is a NAME
    keyword search that ignores the UEI string and returns the top-5 recipients
    by spending, so it "resolved" a UEI only when that entity's name happened to
    rank in the top 5 (Lockheed worked; 1,292 obscure parents did not -> 1/1293).

    The endpoint that actually keys on the UEI is
    POST /search/spending_by_category/recipient/ with {filters:{keywords:[UEI]}}:
    it returns rows carrying `uei` + `recipient_id` natively (same native pairing
    that seeded data/contractor_recipients.json).

    Two acceptance rules, strictest first:
      1. EXACT-UEI match: a returned row whose `uei` equals the query (prefer a
         -P id, else the entity's own -C id). Literal string equality; always safe.
      2. SUFFIX-NORMALIZED-NAME match (tail recovery, 2026-07-22): many stored
         parent KEYS are not the entity's UEI at all (they are old -C hashes /
         DUNS-era ids that USASpending still indexes as a keyword), so rule 1
         never fires even though the correct recipient IS in the results (e.g. key
         C1X5PJL441B8 -> WORLD WIDE TECHNOLOGY LLC, whose real uei is
         C8VFSNKTMQB6). When stored_name is given, accept a returned row whose
         normalized name equals the stored parent name. This is an equality test,
         NOT a similarity score, but NOT literal-exact (norm_name equates
         CORP/CO/INC/...); recovered 16/25 of the tail in a dry run.

    Deliberately NOT done: accepting the top result by spending amount when the
    name does not match. That top row is usually the parent's largest SUBSIDIARY
    (Danaher->Cepheid, Vectrus->V2X, BWX->BWXT Y-12), so accepting it would link
    a parent to one of its own children. Those ~36% stay unresolved and keep
    contractorLink()'s honest UEI-search fallback."""
    r = post(
        f"{API}/search/spending_by_category/recipient/",
        {
            "filters": {
                "keywords": [uei],
                "time_period": [{"start_date": "2007-10-01", "end_date": date.today().isoformat()}],
            },
            "limit": 25,
        },
    )
    results = [x for x in r.get("results", []) if x.get("recipient_id")]
    if not results:
        return None

    # Rule 1: exact-UEI match (prefer -P).
    cand = [x for x in results if x.get("uei") == uei]
    if cand:
        p = next((x for x in cand if str(x.get("recipient_id", "")).endswith("-P")), None) or cand[0]
        return p.get("recipient_id")

    # Rule 2: suffix-normalized name match (tail recovery). Prefer -P, then the
    # highest-spending matching row.
    if stored_name:
        target = _norm_name(stored_name)
        if target:
            matches = [x for x in results if _norm_name(x.get("name")) == target]
            if matches:
                matches.sort(key=lambda x: -(x.get("amount") or 0))
                p = next((x for x in matches if str(x.get("recipient_id", "")).endswith("-P")), None) or matches[0]
                return p.get("recipient_id")

    return None


def collapse_primes(dag):
    """Item 3 (conservative, government-sourced): collapse a big prime's many
    same-named parent UEIs into its dominant parent ONLY where the government's
    own award-level parent edge already links the minor UEI to the dominant one.

    A "prime family" is a set of parent UEIs sharing a normalized registered
    name (e.g. the ~22 "LOCKHEED MARTIN CORPORATION" UEIs) with a clear dominant
    (the one holding the most children). This does NOT collapse on the name --
    the name only *groups candidates*; the collapse edge itself is the
    government's edges[minor] == dominant. That keeps it fuzzy-free.

    NOTE: the fuller collapse (minor UEIs that are descendants of the dominant
    per GET /recipient/children/<-P id>/ but NOT via the award-level column)
    is deliberately NOT done here: that endpoint is keyed on the -P recipient_id
    and only pays off once parent_ids are resolved. Deferred, documented in
    [internal note, not in this copy]. Writes dag['prime_closure'] {minor_uei: dominant_uei}."""
    from collections import Counter, defaultdict

    edges = dag["edges"]
    names = dag.get("names", {})
    child_count = Counter(edges.values())

    by_name = defaultdict(list)
    for p in set(edges.values()):
        nm = (names.get(p, "") or "").upper().replace(".", "").replace(",", "").strip()
        if nm:
            by_name[nm].append(p)

    closure = {}
    families = 0
    for ps in by_name.values():
        if len(ps) < 2:
            continue
        ps.sort(key=lambda u: -child_count.get(u, 0))
        dominant = ps[0]
        collapsed_any = False
        for minor in ps[1:]:
            if edges.get(minor) == dominant:  # government award edge, not the name
                closure[minor] = dominant
                collapsed_any = True
        if collapsed_any:
            families += 1
    dag["prime_closure"] = closure
    print(
        f"  prime closure: {len(closure)} same-name parent UEIs collapse to a dominant "
        f"across {families} families (award-edge confirmed, no name matching)"
    )
    return closure


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scope", choices=["visible", "surfaced", "all"], default="visible")
    ap.add_argument("--limit", type=int, default=0, help="max LIVE calls (0 = no cap)")
    ap.add_argument("--local-only", action="store_true", help="no HTTP; resolve only from the local recipient map")
    ap.add_argument("--primes", action="store_true", help="also compute the big-prime family closure (item 3)")
    ap.add_argument("--sleep", type=float, default=0.15, help="seconds between live calls (politeness)")
    ap.add_argument("--agency", action="append", default=[],
                    help="B6: only parents surfaced in this agency's dedup2 files (repeatable)")
    args = ap.parse_args()

    dag = load_json(DAG_PATH)
    dag.setdefault("parent_ids", {})
    parent_ids = dag["parent_ids"]

    local_map = {}
    if RECIPIENTS_PATH.exists():
        local_map = load_json(RECIPIENTS_PATH).get("by_uei", {})

    targets = parents_in_scope(dag, args.scope, set(args.agency))
    print(f"scope={args.scope}: {len(targets):,} distinct parent UEIs")
    print(f"already resolved in DAG: {sum(1 for p in targets if p in parent_ids):,}")

    # Pass 1: free local resolution.
    local_hits = 0
    for p in targets:
        if p in parent_ids:
            continue
        rec = local_map.get(p)
        if rec and rec.get("id"):
            parent_ids[p] = rec["id"]
            local_hits += 1
    print(f"resolved from local recipient map (free, no HTTP): {local_hits:,}")

    # Pass 2: live resolution for the remainder.
    remaining = [p for p in targets if p not in parent_ids]
    print(f"need a live /recipient/ call: {len(remaining):,}")

    live_hits = 0
    live_calls = 0
    dag_names = dag.get("names", {})
    if not args.local_only and remaining:
        for i, uei in enumerate(sorted(remaining), 1):
            if args.limit and live_calls >= args.limit:
                break
            try:
                # Pass the stored parent name so resolve_live can fall back to an
                # exact-name match when the stored key is not the entity's UEI
                # (tail recovery, 2026-07-22).
                rid = resolve_live(uei, stored_name=dag_names.get(uei))
                live_calls += 1
                if rid:
                    parent_ids[uei] = rid
                    live_hits += 1
            except (HTTPError, URLError, TimeoutError, ValueError):
                live_calls += 1
            if i % 100 == 0:
                print(f"    live {live_calls} calls, {live_hits} resolved")
            time.sleep(args.sleep)

    prime_closure = {}
    if args.primes:
        prime_closure = collapse_primes(dag)

    # Honesty log: what stayed unresolved and why.
    still_unresolved = [p for p in targets if p not in parent_ids]
    print("-" * 60)
    print(f"parent_ids now: {len(parent_ids):,} total in DAG")
    print(f"  this run: +{local_hits:,} local, +{live_hits:,} live ({live_calls} calls)")
    if still_unresolved:
        print(
            f"  LEFT UNRESOLVED (intentional; honest UEI-search fallback): "
            f"{len(still_unresolved):,} of {len(targets):,} in-scope parents"
        )
        if args.limit and not args.local_only:
            print(f"  (hit --limit {args.limit}; re-run to continue -- already-resolved parents are skipped)")

    dag["counts"] = dag.get("counts", {})
    dag["counts"]["parent_ids_resolved"] = len(parent_ids)
    if prime_closure:
        dag["counts"]["prime_closure"] = len(prime_closure)

    with open(DAG_PATH, "w") as f:
        json.dump(dag, f, separators=(",", ":"))
        f.write("\n")
    print(f"wrote {DAG_PATH}")
    print("next: uv run python3 scripts/finish_der7_landing.py && uv run python3 scripts/build_contractor_scatter.py")


if __name__ == "__main__":
    main()
