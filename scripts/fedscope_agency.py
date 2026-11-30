#!/usr/bin/env python3
"""Which agency a FedScope record belongs to, read from the cube's agency field.

NEXT item 116. Several extractors took the agency from the first two characters
of the subagency code (AGYSUB "HU05" -> "HU"). That holds for almost every
record, but not all: the Mar 2025 employment cube has 423 HUD records with
AGY = "HU" and AGYSUB = "NA" ("No Data Reported"), which the prefix rule filed
under a non-agency "NA" and dropped ([internal note, not in this copy]). The
agency belongs to the agency field, so read it from there:

  - Mar 2025 pipe cube: the `AGY` column on every row.
  - Apr 2026 and later FWD record cubes: the `agency_code` column.
  - Sep 2024 comma cube: FACTDATA has no agency column, only AGYSUB; the cube's
    own DTagy.txt dimension table maps every AGYSUB to its AGY. A record whose
    AGYSUB is missing from DTagy.txt is an error, never a prefix guess.

Self-test: uv run python3 -m unittest tests/python/test_fedscope_agency.py -v
"""

from __future__ import annotations

import csv
from pathlib import Path


def dtagy_path(fact_file: Path) -> Path:
    """The DTagy.txt dimension table that sits beside a Sep 2024 FACTDATA file."""
    return Path(fact_file).parent / "DTagy.txt"


def load_dtagy(path: Path) -> dict[str, str]:
    """AGYSUB -> AGY from a FedScope DTagy.txt (comma, header AGYTYP,...,AGY,AGYT,AGYSUB,AGYSUBT)."""
    table: dict[str, str] = {}
    with open(path, encoding="utf-8", errors="replace") as fh:
        for row in csv.DictReader(fh):
            table[row["AGYSUB"].strip()] = row["AGY"].strip()
    if not table:
        raise ValueError(f"{path}: no AGYSUB -> AGY rows")
    return table


def comma_agency(agysub: str, dtagy: dict[str, str]) -> str:
    """Agency code of a Sep 2024 comma-cube record, via the cube's DTagy.txt."""
    try:
        return dtagy[agysub]
    except KeyError:
        raise ValueError(
            f"AGYSUB {agysub!r} is not in DTagy.txt; refusing to guess its agency "
            "from the code prefix"
        ) from None
