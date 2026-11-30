#!/usr/bin/env python3
"""Reader for data/cfo_act_agencies.json, the canonical 24 CFO Act agencies.

Every build script that picks an agency set should import this instead of
keeping its own list (plan: [internal note, not in this copy], section 3). The code
systems are deliberately separate functions because they collide: DHS is 070
in USASpending but 024 in OMB, and 024 in USASpending is OPM.

Usage from another script in scripts/:

    import cfo_act
    for a in cfo_act.load():
        ...

Self-test (doctests below):

    uv run python3 scripts/cfo_act.py --selftest

>>> len(load())
24
>>> [a["key"] for a in load()][:3]
['ag', 'commerce', 'defense']
>>> by_key()["dhs"]["usaspending_toptier"], by_key()["dhs"]["omb_budget_agency"]
('070', '024')
>>> toptier_map()["opm"], toptier_map()["labor"]
('024', '1601')
>>> fedscope_targets()["DD"], fedscope_targets()["AR"], fedscope_targets()["SZ"]
('defense', 'defense', 'ssa')
>>> fedscope_targets(components=False).get("AR") is None
True
>>> len(fedscope_targets(components=False))
24
"""

from __future__ import annotations

import json
import sys
from functools import lru_cache
from pathlib import Path

CANONICAL_PATH = Path(__file__).resolve().parent.parent / "data" / "cfo_act_agencies.json"


@lru_cache(maxsize=1)
def _document() -> dict:
    with open(CANONICAL_PATH, encoding="utf-8") as f:
        return json.load(f)


def document() -> dict:
    """The whole canonical file (authority, code_systems, agencies, known_gaps)."""
    return _document()


def load() -> list[dict]:
    """The 24 agencies, in statutory order (31 U.S.C. 901(b))."""
    return list(_document()["agencies"])


def by_key() -> dict[str, dict]:
    """agency key ('state', 'dhs', ...) -> agency record."""
    return {a["key"]: a for a in load()}


def fedscope_targets(components: bool = True) -> dict[str, str]:
    """FedScope 2-char agency code -> agency key.

    With components=True (the default) Defense's four FedScope agencies
    (DD, AR, NV, AF) all map to 'defense', which is what an extract that
    sums by AGYSUB prefix needs. With components=False only each agency's
    primary code is returned (24 entries).
    """
    out: dict[str, str] = {}
    for a in load():
        codes = a["fedscope_components"] if components else [a["fedscope"]]
        for code in codes:
            out[code] = a["key"]
    return out


def fedscope_names() -> dict[str, str]:
    """Primary FedScope code -> canonical name, in statutory order (24 entries).

    The target list of the FedScope extracts (batch B2b): their output files
    are keyed by the primary code, so Defense is 'DD' and its other
    components are folded in with fedscope_merge().

    >>> fedscope_names()["DD"], fedscope_names()["SZ"], len(fedscope_names())
    ('Department of Defense', 'Social Security Administration', 24)
    """
    return {a["fedscope"]: a["name"] for a in load()}


def fedscope_merge() -> dict[str, str]:
    """Secondary FedScope component code -> its agency's primary code.

    Today only Defense has components (Army, Navy, Air Force fold into DD,
    DATA.65); an extract maps a record's 2-char code through this before
    filtering on fedscope_names().

    >>> fedscope_merge()
    {'AR': 'DD', 'NV': 'DD', 'AF': 'DD'}
    """
    return {
        code: a["fedscope"]
        for a in load()
        for code in a["fedscope_components"]
        if code != a["fedscope"]
    }


def toptier_map() -> dict[str, str]:
    """agency key -> USASpending toptier code (NOT the OMB budget code)."""
    return {a["key"]: a["usaspending_toptier"] for a in load()}


def usaspending_agencies() -> dict[str, dict[str, str]]:
    """agency key -> {"code": USASpending toptier code, "name": USASpending's own name}.

    The shape the USASpending fetch scripts used to type by hand. The name is
    USASpending's (spending_by_category filters toptier agencies by name), which
    is not always the canonical name: USAID is 'Agency for International
    Development' there, and the canonical name returns zero rows.

    >>> usaspending_agencies()["usaid"]
    {'code': '072', 'name': 'Agency for International Development'}
    >>> usaspending_agencies()["opm"]["code"], len(usaspending_agencies())
    ('024', 24)
    """
    return {
        a["key"]: {"code": a["usaspending_toptier"], "name": a["usaspending_name"]} for a in load()
    }


def omb_map() -> dict[str, str]:
    """agency key -> OMB budget agency code (budauth numbering).

    Not enough on its own for USAID: its agency code 184 is all of
    International Assistance Programs. Pair it with omb_bureau_map().
    """
    return {a["key"]: a["omb_budget_agency"] for a in load()}


def omb_bureau_map() -> dict[str, str | None]:
    """agency key -> OMB budget bureau code within omb_map()'s agency, or None.

    None means the whole OMB agency code is the agency. Today only usaid has a
    bureau ("15" under "184").
    """
    return {a["key"]: a.get("omb_budget_bureau") for a in load()}


def order() -> list[str]:
    """Agency keys in statutory order."""
    return [a["key"] for a in load()]


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        import doctest

        failures, tests = doctest.testmod(verbose=False)
        if failures:
            sys.exit(1)
        print(f"selftest OK ({tests} doctests)")
    else:
        for a in load():
            print(
                f"{a['key']:15} {a['fedscope']:3} {a['usaspending_toptier']:5} {a['cgac']:4} {a['omb_budget_agency']:4} {a['name']}"
            )
