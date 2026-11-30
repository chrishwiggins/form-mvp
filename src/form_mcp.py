# /// script
# requires-python = ">=3.14"
# dependencies = ["mcp>=2,<3"]
# ///
"""Local MCP server over FORM's published data files (stdio, read-only).

Lets any MCP client (Claude Code, Claude Desktop, other agents) query the same
JSON the site serves, with the user's own model key paying for the model: the
server only reads files under data/. Every tool result carries `source`,
`as_of` and `regenerate`, so an answer can be traced to the file and the
command that built it.

Run it (stdio):
    uv run --script src/form_mcp.py
Register with Claude Code:
    claude mcp add form -- uv run --script <repo>/src/form_mcp.py
Smoke-test without a client:
    uv run --script src/form_mcp.py --selftest

Never served: data_notes.json and contractor_name_notes.json. Those are
PM/developer-only on the site (C1 fix, 0dffa06), and this server has no roles,
so it must not read them. ALLOWED_FILES below is the guard; the tool functions
open files only through _load(), which enforces it.

The tool functions are plain Python and do not import mcp, so tests can call
them directly (tests/python/test_form_mcp.py).
"""

import json
import re
import sys
from functools import cache, wraps
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"

FORBIDDEN = {"data_notes.json", "contractor_name_notes.json"}
CONTRACTOR_FILE = re.compile(r"^([a-z]+)_contractors_fy(\d{4})_dedup2\.json$")
MAX_HITS = 50


def _allowed(rel: str) -> bool:
    name = Path(rel).name
    if name in FORBIDDEN or ".." in Path(rel).parts or Path(rel).is_absolute():
        return False
    if rel in {"agencies.json", "headcount_monthly.json", "plum_book_current.json",
               "recipient_synth.json"}:
        return True
    if rel.startswith("contractors/") and CONTRACTOR_FILE.match(name):
        return True
    if rel.startswith("recipient_timelines/") and name.endswith(".json"):
        return True
    return False


@cache
def _load(rel: str):
    if not _allowed(rel):
        raise PermissionError(f"data/{rel} is not served by this server")
    return json.loads((DATA / rel).read_text())


def _edition_ok(fn):
    """The open-source edition ships a subset of data/ (no recipient
    timelines), so a tool whose file is absent says so instead of raising."""
    @wraps(fn)
    def inner(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except FileNotFoundError as e:
            missing = Path(e.filename).relative_to(DATA.parent) if e.filename else "a data file"
            return {"error": f"{missing} is not in this edition of FORM",
                    "not_in_edition": True}
    return inner


def _prov(source: str, as_of, regenerate: str, files: list[str]) -> dict:
    return {"source": source, "as_of": as_of, "regenerate": regenerate,
            "files": [f"data/{f}" for f in files]}


# ---------------------------------------------------------------- agencies

def list_agencies() -> dict:
    """The 15 agencies with org charts, plus every OPM agency code with a headcount series."""
    a = _load("agencies.json")
    h = _load("headcount_monthly.json")
    charts = [{"key": k, "name": v["name"], "fedscope_code": v.get("fedscope_code"),
               "org_count": v.get("org_count"), "total_employees": v.get("total_employees")}
              for k, v in a["agencies"].items()]
    opm = {code: v["name"] for code, v in h["agencies"].items()}
    plum = sorted(_load("plum_book_current.json")["agencies"])
    return {"org_chart_agencies": charts, "opm_headcount_codes": opm, "plum_agencies": plum,
            **_prov("FORM agencies.json; OPM employment snapshots; OPM Plum Book",
                    a.get("updated"), "see each tool's regenerate field",
                    ["agencies.json", "headcount_monthly.json", "plum_book_current.json"])}


# ---------------------------------------------------------------- workforce

def workforce(agency_code: str, subagency_code: str | None = None,
              start: str | None = None, end: str | None = None) -> dict:
    """Monthly federal civilian headcount for one OPM agency code (e.g. VA, HS, DD),
    optionally one subagency code (e.g. VABE). Months are YYYY-MM."""
    h = _load("headcount_monthly.json")
    ag = h["agencies"].get(agency_code.upper())
    if ag is None:
        return {"error": f"no OPM agency code {agency_code!r}; call list_agencies"}
    name, series = ag["name"], ag["total"]
    if subagency_code:
        sub = (ag.get("subagencies") or {}).get(subagency_code.upper())
        if sub is None:
            return {"error": f"no subagency {subagency_code!r} under {agency_code}",
                    "subagencies": {k: v["name"] for k, v in (ag.get("subagencies") or {}).items()}}
        name, series = sub["name"], sub["series"]
    points = [{"month": m, "headcount": n} for m, n in zip(h["months"], series)
              if (not start or m >= start) and (not end or m <= end)]
    return {"agency": name, "series": points,
            "subagencies": None if subagency_code else
            {k: v["name"] for k, v in (ag.get("subagencies") or {}).items()},
            **_prov(h["source"], h["months"][-1], "built from the OPM cubes; the build script is not in this copy",
                    ["headcount_monthly.json"])}


# ---------------------------------------------------------------- plum

def plum(agency: str, organization: str | None = None) -> dict:
    """Plum Book senior political positions for one agency key (e.g. dhs, usaid).
    These are POSITIONS (filled or vacant), not headcount."""
    p = _load("plum_book_current.json")
    a = p["agencies"].get(agency.lower())
    if a is None:
        return {"error": f"no Plum agency {agency!r}", "agencies": sorted(p["agencies"])}
    out = {k: a[k] for k in ("total_positions", "filled", "vacant", "by_type") if k in a}
    orgs = a.get("organizations") or {}
    if organization:
        hits = {n: o for n, o in orgs.items() if organization.lower() in n.lower()}
        out["organizations"] = hits
    else:
        out["organizations"] = {n: {k: o.get(k) for k in ("total", "filled", "vacant")}
                                for n, o in orgs.items()}
    return {"agency": agency.lower(), "units": "positions, not employees", **out,
            "counting_rule": p.get("counting_rule"),
            **_prov(p["source"], p["as_of"], p["regenerate"], ["plum_book_current.json"])}


# ---------------------------------------------------------------- contractors

@cache
def _contractor_files() -> list[tuple[str, int, str]]:
    out = []
    for f in sorted((DATA / "contractors").iterdir()):
        m = CONTRACTOR_FILE.match(f.name)
        if m:
            out.append((m.group(1), int(m.group(2)), f"contractors/{f.name}"))
    return out


def search_contractors(name: str, fiscal_year: int | None = None,
                       agency: str | None = None) -> dict:
    """Case-insensitive substring search of contractor names across the per-agency
    top-3000 rollup files (government parent-UEI rollup, FY2024 and FY2025)."""
    q = name.strip().lower()
    if len(q) < 3:
        return {"error": "query must be at least 3 characters"}
    hits, files = [], []
    for ag, fy, rel in _contractor_files():
        if (fiscal_year and fy != fiscal_year) or (agency and ag != agency.lower()):
            continue
        files.append(rel)
        for c in _load(rel)["contractors"]:
            if q in (c.get("name") or "").lower():
                hits.append({"agency": ag, "fiscal_year": fy, "name": c["name"],
                             "uei": c.get("uei"), "recipient_id": c.get("recipient_id"),
                             "amount": c.get("amount"), "contracts": c.get("contracts")})
    hits.sort(key=lambda r: -(r["amount"] or 0))
    return {"query": name, "count": len(hits), "hits": hits[:MAX_HITS],
            "truncated": len(hits) > MAX_HITS,
            "coverage": "top 3000 contractors per agency per year by obligated amount",
            **_prov("USASpending.gov spending_by_category/recipient, rolled up to "
                    "government parent UEI", None,
                    "make refresh-spending",
                    files)}


# ---------------------------------------------------------------- timelines

def recipient_timeline(uei: str) -> dict:
    """Yearly obligations for one recipient (by UEI), plus the two synthetic-control
    screens' p and q if scored. c = change-of-administration screen, r = party screen."""
    idx = _load("recipient_timelines/index.json")
    rid = idx["by_uei"].get(uei.strip().upper())
    if rid is None:
        return {"error": f"no cached timeline for UEI {uei!r}",
                "cached_recipients": idx.get("count")}
    t = _load(f"recipient_timelines/{rid}.json")
    s = _load("recipient_synth.json")
    u = s["units"].get(rid, {})
    screens = {}
    if "c" in u:
        p, q, gap = u["c"]
        screens["change_of_administration"] = {"p": p, "q": q, "gap": gap}
    if "r" in u:
        p, q, eff = u["r"]
        screens["party"] = {"p": p, "q": q, "effect": eff}
    return {"name": t.get("name"), "uei": t.get("uei"), "recipient_id": rid,
            "years": t["years"], "screens": screens or None,
            "screens_note": "p is the raw permutation p-value; q is Benjamini-Hochberg "
                            "corrected across all scored contractors. A screen, not a "
                            "finding: no claim about intent. Method: "
                            "[internal note, not in this copy]",
            **_prov("USASpending.gov " + t["request"]["url"], t.get("fetched_at"),
                    "uv run python3 [internal script, not in this copy]; "
                    "uv run python3 [internal script, not in this copy]",
                    [f"recipient_timelines/{rid}.json", "recipient_synth.json"])}


TOOLS = [_edition_ok(f) for f in (list_agencies, workforce, plum, search_contractors,
                                  recipient_timeline)]


def selftest() -> int:
    t = {f.__name__: f for f in TOOLS}
    checks = [
        ("list_agencies", t["list_agencies"]()),
        ("workforce VA", t["workforce"]("VA", start="2025-01")),
        ("plum dhs", t["plum"]("dhs")),
        ("contractors lockheed", t["search_contractors"]("lockheed", fiscal_year=2024)),
        ("timeline ZFN2JJXBLZT3", t["recipient_timeline"]("ZFN2JJXBLZT3")),
    ]
    bad = 0
    for label, r in checks:
        if r.get("not_in_edition"):
            print("skip " + label, r["error"])
            continue
        ok = "error" not in r
        bad += not ok
        print(("ok   " if ok else "ERR  ") + label, json.dumps(r, default=str)[:160])
    return 1 if bad else 0


def main() -> None:
    if "--selftest" in sys.argv:
        sys.exit(selftest())
    from mcp.server.mcpserver import MCPServer

    server = MCPServer("form", instructions=(
        "Read-only access to FORM (form-research.org) federal-capacity data: OPM headcount, "
        "Plum Book positions, USASpending contractors and timelines. Cite the "
        "source and as_of fields of every result. Describe, do not allege intent."))
    for fn in TOOLS:
        server.add_tool(fn)
    server.run()


if __name__ == "__main__":
    main()
