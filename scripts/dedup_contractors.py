#!/usr/bin/env python3
"""
Conservative contractor deduplication.

Merges raw contractor records whose names are identical after a *conservative*
normalization (strip punctuation, collapse whitespace, standardize a small set
of business suffixes). Does NOT do fuzzy/probabilistic matching: two names only
merge if they normalize to the exact same string. This avoids the false-merge
risk (e.g. "OLGOONIK INNOVATIONS" vs "OLGOONIK SOLUTIONS" stay separate).

Amounts are net-summed across merged variants (including negative deobligations),
matching how USASpending reports net obligation. The output preserves the exact
input schema (name/recipient_id/amount/contracts/fiscal_year) and re-sorts by
amount descending. The merged record keeps the longest original name variant as
its display name.

Usage:
    python3 scripts/dedup_contractors.py            # dry run, prints summary
    python3 scripts/dedup_contractors.py --write     # overwrite files in place

A merge log is written to out/contractor_dedup_log.json regardless.
"""

import glob
import json
import os
import re
import sys
from collections import defaultdict

CONTRACTORS_DIR = "data/contractors"
LOG_PATH = "out/contractor_dedup_log.json"

# Files that are NOT per-agency contractor lists (skip them)
SKIP_BASENAMES = {
    "contractors_summary_fy2024.json",
    "contractors_summary_fy2025.json",
    "contractors_summary_fy2025_oct_jun.json",
    "contractors_summary_fy2026_oct_jun.json",
}


def normalize(name):
    """Conservative normalization: punctuation + whitespace + suffix standardization."""
    if not name:
        return ""
    n = name.upper().strip()
    n = re.sub(r"[.,]", " ", n)  # periods/commas -> space
    n = re.sub(r"\s+", " ", n)  # collapse whitespace
    # standardize a small, safe set of suffix spellings
    n = re.sub(r"\bINCORPORATED\b", "INC", n)
    n = re.sub(r"\bCORPORATION\b", "CORP", n)
    n = re.sub(r"\bLIMITED\b", "LTD", n)
    n = re.sub(r"\bCOMPANY\b", "CO", n)
    return n.strip()


# Tokens dropped when building the aggressive "fuzzy" match key. These are
# common business-entity suffixes; removing them collapses e.g.
# "ACME SOLUTIONS LLC" and "ACME SOLUTIONS INC" to the same key. This is the
# aggressive mode (dedup=2/3); it can over-merge distinct firms, which is why
# the default conservative mode (dedup=1) does NOT use it.
_FUZZY_DROP = {
    "INC",
    "CORP",
    "LLC",
    "LLP",
    "LP",
    "LTD",
    "CO",
    "PLC",
    "PC",
    "PA",
    "GROUP",
    "HOLDINGS",
    "ENTERPRISES",
    "ENTERPRISE",
    "SERVICES",
    "SERVICE",
    "SYSTEMS",
    "SOLUTIONS",
    "TECHNOLOGIES",
    "TECHNOLOGY",
    "INTERNATIONAL",
    "USA",
    "US",
    "THE",
    "AND",
}


def fuzzy_key(name):
    """Aggressive match key: uppercase, drop all non-alphanumerics, drop common
    suffix/filler tokens. More collisions than normalize() -> more merging."""
    if not name:
        return ""
    n = name.upper()
    n = re.sub(r"[^A-Z0-9 ]", " ", n)  # drop punctuation entirely
    toks = [t for t in n.split() if t and t not in _FUZZY_DROP]
    return " ".join(toks)


def extract_records(data):
    """Return (records_list, container_kind). Handles both dict-wrapped and bare-list files."""
    if isinstance(data, list):
        return data, "list"
    if isinstance(data, dict) and isinstance(data.get("contractors"), list):
        return data["contractors"], "dict"
    return None, None


def dedup_records(records, match="conservative", sums="net", dag=None):
    """Merge records. Returns (deduped_list, merges).

    match: "conservative" (normalize: punctuation+suffix only),
           "fuzzy" (fuzzy_key: drop all punctuation + filler tokens), or
           "parent" (group by USASpending's SAM.gov child->parent UEI edge
           from `dag`; deterministic, no string matching. Rows with a UEI
           roll up to dag.edges[uei]; rows without a UEI keep the
           conservative name grouping and honest fallback).
    sums:  "net" (sum all amounts incl. negatives) or
           "positive" (sum only positive amounts).
    dag:   required for match="parent"; dict with "edges"{child_uei:parent_uei},
           "names"{uei:name}, "parent_ids"{parent_uei:recipient_id}.
    """
    clusters = defaultdict(list)
    if match == "parent":
        if not dag:
            raise ValueError("match='parent' requires a dag")
        edges = dag.get("edges", {})
        for r in records:
            u = r.get("uei")
            if u:
                # roll up to the government-defined ultimate parent UEI
                clusters[("uei", edges.get(u, u))].append(r)
            else:
                # no UEI: fall back to conservative name grouping (honest)
                clusters[("name", normalize(r.get("name")))].append(r)
    else:
        keyfn = normalize if match == "conservative" else fuzzy_key
        for r in records:
            clusters[keyfn(r.get("name"))].append(r)

    deduped = []
    merges = []  # log entries for clusters that actually merged

    dag_names = (dag or {}).get("names", {})
    dag_parent_ids = (dag or {}).get("parent_ids", {})

    for norm, group in clusters.items():
        if len(group) == 1 and not (match == "parent" and isinstance(norm, tuple) and norm[0] == "uei"):
            deduped.append(dict(group[0]))
            continue

        if sums == "positive":
            total_amount = sum((r.get("amount") or 0) for r in group if (r.get("amount") or 0) > 0)
        else:
            total_amount = sum((r.get("amount") or 0) for r in group)
        total_contracts = sum((r.get("contracts") or 0) for r in group)

        if match == "parent" and isinstance(norm, tuple) and norm[0] == "uei":
            # Government-defined rollup: the merged row IS the parent entity.
            parent_uei = norm[1]
            uei = parent_uei
            rid = dag_parent_ids.get(parent_uei)
            # Prefer the parent's canonical name from the DAG; else longest variant.
            display = dag_names.get(parent_uei) or max((r.get("name") or "" for r in group), key=len)
        else:
            # Display name: longest original variant (most complete punctuation)
            display = max((r.get("name") or "" for r in group), key=len)
            # Entity keys (DER.7): a merged row keeps uei/recipient_id only when
            # the group agrees on exactly one non-null value. Ambiguity yields
            # null and the frontend's honest search fallback; never guess.
            ueis = {r.get("uei") for r in group if r.get("uei")}
            rids = {r.get("recipient_id") for r in group if r.get("recipient_id")}
            uei = ueis.pop() if len(ueis) == 1 else None
            rid = rids.pop() if len(rids) == 1 else None
        fy = next((r.get("fiscal_year") for r in group if r.get("fiscal_year")), None)

        merged = {
            "name": display,
            "recipient_id": rid,
            "uei": uei,
            "amount": round(total_amount, 2),
            "contracts": total_contracts,
            "fiscal_year": fy,
        }
        if match == "parent" and isinstance(norm, tuple) and norm[0] == "uei":
            merged["consolidation"] = "usaspending-parent-uei"
            # Mark a parent that masks a tree: >1 distinct child UEI rolled up.
            # The frontend asterisks these (a collapsed corporate family, not a
            # standalone firm) and will link to /contractors/{parent}.html (PM.21).
            child_ueis = {r.get("uei") for r in group if r.get("uei")}
            if len(child_ueis) > 1:
                merged["masks_children"] = len(child_ueis)
        deduped.append(merged)
        merges.append(
            {
                "normalized": norm,
                "display_name": display,
                "variants": [{"name": r.get("name"), "amount": r.get("amount")} for r in group],
                "merged_amount": round(total_amount, 2),
            }
        )

    # Sort descending by amount, like the source files
    deduped.sort(key=lambda r: r.get("amount") or 0, reverse=True)
    return deduped, merges


_DAG_CACHE = None
GOV_NAMES_PATH = os.path.join(os.path.dirname(__file__), "..", "data", "contractor_parent_names.json")


def load_gov_parent_names(path=GOV_NAMES_PATH):
    """USASpending's own recipient name per parent UEI ({uei: name}), from
    data/contractor_parent_names.json ([internal script, not in this copy]). Empty when
    the file is absent."""
    if not os.path.exists(path):
        return {}
    with open(path) as f:
        doc = json.load(f)
    # Authority layout ([internal script, not in this copy], 2026-10-04): the display
    # name is the `preferred` of each accepted, individual or held record (a
    # held record keeps the name FORM already showed; NEXT 113); not_found
    # records keep the DAG's own name. The flat pre-authority `names` map still
    # reads. Same set as DISPLAY_STATUSES in [internal script, not in this copy].
    if "records" in doc:
        # `individual` records display the UEI alone (no personal name).
        return {
            u: display_form(r["preferred"])
            for u, r in doc["records"].items()
            if r["status"] in ("accepted", "individual", "held")
        }
    return doc.get("names", {})


def overlay_gov_names(dag, gov_names):
    """Return the DAG with `names` overlaid by the government's name per UEI.

    The DAG's names come from the bulk award CSVs' recipient_parent_name, a
    per-award snapshot that can be stale or wrong (FAZSFFE6CST9 = "WICO
    LIMITED" on FY2024 rows; USASpending calls that UEI "GENERAL DYNAMICS
    CORP"). The government's current name for the UEI wins (NEXT item 106)."""
    out = dict(dag)
    out["names"] = {
        u: display_form(n) for u, n in {**dag.get("names", {}), **(gov_names or {})}.items()
    }
    return out


def display_form(name):
    """The displayed form of a parent name: runs of whitespace collapsed to one space.

    USASpending writes the comma of "STRATCOMM, INC." as a second space
    ("STRATCOMM  INC."). Browsers collapse it on the page, data files kept it
    (NEXT item 124). The raw string stays a variant in
    data/contractor_parent_names.json; only the display changes."""
    return " ".join(name.split()) if isinstance(name, str) else name


def load_dag():
    """Load data/contractor_parent_dag.json once (the government child->parent
    UEI DAG that match='parent' groups on), with parent names overlaid by
    data/contractor_parent_names.json. Cached module-side."""
    global _DAG_CACHE
    if _DAG_CACHE is None:
        dag_path = os.path.join(os.path.dirname(__file__), "..", "data", "contractor_parent_dag.json")
        with open(dag_path) as f:
            _DAG_CACHE = overlay_gov_names(json.load(f), load_gov_parent_names())
    return _DAG_CACHE


def _dedup_path(path, suffix_name):
    """Insert a suffix before .json: ..._fy2025.json -> ..._fy2025<suffix_name>.json"""
    base, ext = os.path.splitext(path)
    return base + suffix_name + ext


# Any of these suffixes means the file is already a generated variant; skip it.
_GENERATED_SUFFIXES = ("_dedup.json", "_dedup2.json", "_dedup3.json", "_dedup2fuzzy.json")


def process_file(path, write, suffix_name=None, match="conservative", sums="net", dag=None):
    # Never re-process an already-generated variant file
    if path.endswith(_GENERATED_SUFFIXES):
        return None

    with open(path) as f:
        data = json.load(f)

    records, kind = extract_records(data)
    if records is None:
        return None  # not a contractor list

    before = len(records)
    deduped, merges = dedup_records(records, match=match, sums=sums, dag=dag)
    after = len(deduped)

    if write:
        if kind == "list":
            out_data = deduped
        else:
            out_data = dict(data)
            out_data["contractors"] = deduped
        # suffix mode: write a sibling variant file (always, so every source
        # file has a twin the frontend can load by convention).
        # in-place mode: overwrite only when something actually changed.
        if suffix_name:
            out_path = _dedup_path(path, suffix_name)
            with open(out_path, "w") as f:
                json.dump(out_data, f, indent=2)
                f.write("\n")
        elif merges:
            with open(path, "w") as f:
                json.dump(out_data, f, indent=2)
                f.write("\n")

    return {
        "file": os.path.basename(path),
        "before": before,
        "after": after,
        "clusters_merged": len(merges),
        "records_collapsed": before - after,
        "merges": merges,
    }


# Variant definitions for the spending page's ?dedup=N flag.
#   1 = conservative match + net sum        -> *_dedup.json
#   2 = parent-DAG match   + net sum         -> *_dedup2.json  (PROD DEFAULT)
#   3 = fuzzy match       + positive-only   -> *_dedup3.json
# 2026-07-22: the prod default (_dedup2) moved from fuzzy 0.8-similarity name
# matching to the government's SAM.gov child->parent UEI DAG
# (data/contractor_parent_dag.json). No string matching: rows with a UEI roll
# up to their parent UEI; no-UEI rows keep conservative name grouping. The old
# fuzzy variant is preserved as _dedup2fuzzy for A/B and rollback.
VARIANTS = {
    "1": {"suffix": "_dedup", "match": "conservative", "sums": "net"},
    "2": {"suffix": "_dedup2", "match": "parent", "sums": "net"},
    "3": {"suffix": "_dedup3", "match": "fuzzy", "sums": "positive"},
    "2fuzzy": {"suffix": "_dedup2fuzzy", "match": "fuzzy", "sums": "net"},
}


def _arg_value(flag, default=None):
    """Return the value after `flag` in argv, or default."""
    if flag in sys.argv:
        i = sys.argv.index(flag)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
    return default


def main():
    write = "--write" in sys.argv
    variant = _arg_value("--variant")  # "1" | "2" | "3"
    suffix = "--suffix" in sys.argv  # legacy: same as --variant 1

    if variant:
        if variant not in VARIANTS:
            print(f"Unknown --variant {variant!r}; choose 1, 2, or 3.")
            return
        cfg = VARIANTS[variant]
        suffix_name, match, sums = cfg["suffix"], cfg["match"], cfg["sums"]
        write = True
    elif suffix:
        suffix_name, match, sums = "_dedup", "conservative", "net"
        write = True
    else:
        suffix_name, match, sums = None, "conservative", "net"

    dag = load_dag() if match == "parent" else None
    files = sorted(glob.glob(os.path.join(CONTRACTORS_DIR, "*.json")))
    results = []

    for path in files:
        if os.path.basename(path) in SKIP_BASENAMES:
            continue
        res = process_file(path, write, suffix_name=suffix_name, match=match, sums=sums, dag=dag)
        if res is None:
            continue
        results.append(res)

    # Print summary table
    print(f"{'FILE':48} {'BEFORE':>7} {'AFTER':>7} {'MERGED':>7}")
    print("-" * 74)
    total_before = total_after = total_clusters = 0
    for r in results:
        flag = "" if r["clusters_merged"] == 0 else "  <-"
        print(f"{r['file']:48} {r['before']:>7} {r['after']:>7} {r['clusters_merged']:>7}{flag}")
        total_before += r["before"]
        total_after += r["after"]
        total_clusters += r["clusters_merged"]
    print("-" * 74)
    print(f"{'TOTAL':48} {total_before:>7} {total_after:>7} {total_clusters:>7}")
    print()
    print(f"Mode: {'WRITE (files overwritten)' if write else 'DRY RUN (no files changed)'}")

    # Write merge log
    os.makedirs(os.path.dirname(LOG_PATH), exist_ok=True)
    with open(LOG_PATH, "w") as f:
        json.dump(
            {
                "mode": "write" if write else "dry_run",
                "total_before": total_before,
                "total_after": total_after,
                "total_clusters_merged": total_clusters,
                "files": results,
            },
            f,
            indent=2,
        )
        f.write("\n")
    print(f"Merge log: {LOG_PATH}")


if __name__ == "__main__":
    main()
