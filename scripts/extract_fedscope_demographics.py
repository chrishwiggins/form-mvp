#!/usr/bin/env python3
"""
Extract FedScope GS grade, tenure, and age distributions by agency/subagency.

Auto-detects which cube release is available in the FORM dropbox and uses the
newest one. Currently supported releases:

  - 202503 Employment (March 2025):
      Pipe-delimited, three-file split, dimension labels denormalized
      into the FACTDATA (no DT* dimension tables). Numeric LOS (years).
      GRD column values are "REDACTED" for ~771k rows in file 1 and real
      grades in files 2+3. (This said "most small agencies are redacted";
      in the March 2025 separations and accessions cubes the redaction is
      every Defense record, counted 2026-10-01, and ~771k is about the size
      of Defense's civilian workforce, so it is likely Defense here too. Not
      re-counted for this employment cube.)

  - 202409 Employment (Sep 2024):
      Comma-delimited single file, separate DT* dimension tables,
      letter-coded LOS bucket. Legacy schema.

Input: FACTDATA file(s) under the project's raw-data store/data/raw/Fedscope/<cube>/...
Output: data/fedscope_demographics.json
"""

import csv
import json
import os
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

import cfo_act
import fedscope_agency

SCRIPT_DIR = Path(__file__).parent.absolute()
PROJECT_ROOT = SCRIPT_DIR.parent
TSC_PARENT = PROJECT_ROOT.parent.parent  # the collaboration folder
# FEDSCOPE_ROOT in the environment overrides the default (a git worktree has no ../../the project's raw-data store).
FEDSCOPE_ROOT = Path(
    os.environ.get("FEDSCOPE_ROOT") or TSC_PARENT / "raw-data" / "data" / "raw" / "Fedscope"
)
OUTPUT_FILE = PROJECT_ROOT / "data" / "fedscope_demographics.json"

# The 24 CFO Act agencies (batch B2b of [internal note, not in this copy]): primary
# FedScope code -> canonical name, from data/cfo_act_agencies.json. Until
# 2026-10-04 this was a private list of 15.
TARGET_AGENCIES = cfo_act.fedscope_names()

# DATA.65 (2026-08-25): OPM FedScope files the Department of Defense as FOUR
# top-level agencies: DD (department-wide organizations: OSD, DHA, DLA, DFAS,
# DoDEA and the other defense agencies), AR (Army), NV (Navy), AF (Air Force).
# Tracking DD alone put Defense at 158,898 employees, a fifth of the department,
# while every other Defense figure on the site and the OPM Workforce Changes
# export (772,549) cover all four. Fold the military departments into DD here so
# every downstream file (fedscope_changes.json, the demographics charts, the
# headcount chart) inherits the whole department. Subagency codes keep their own
# prefixes (AR.., NV.., AF..), and per-code totals are kept under `components`.
# Derived from Defense's fedscope_components in the canonical file:
# {"AR": "DD", "NV": "DD", "AF": "DD"}.
MERGE_INTO_AGENCY = cfo_act.fedscope_merge()
COMPONENT_NAMES = {
    "DD": "Department of Defense (department-wide organizations)",
    "AR": "Department of the Army",
    "NV": "Department of the Navy",
    "AF": "Department of the Air Force",
}

# GS grade labels (canonical, unchanged across releases). "**" = non-GS payplan,
# "REDACTED" = OPM withheld the grade in the newer redacted releases.
GS_LABELS = {
    "**": "Non-GS",
    "01": "GS-1",
    "02": "GS-2",
    "03": "GS-3",
    "04": "GS-4",
    "05": "GS-5",
    "06": "GS-6",
    "07": "GS-7",
    "08": "GS-8",
    "09": "GS-9",
    "10": "GS-10",
    "11": "GS-11",
    "12": "GS-12",
    "13": "GS-13",
    "14": "GS-14",
    "15": "GS-15",
    "REDACTED": "Withheld (OPM redaction)",
}

# Tenure bucket labels.
TENURE_LABELS = {
    "A": "Less than 1 year",
    "B": "1-2 years",
    "C": "3-4 years",
    "D": "5-9 years",
    "E": "10-14 years",
    "F": "15-19 years",
    "G": "20-24 years",
    "H": "25-29 years",
    "I": "30-34 years",
    "J": "35+ years",
    "Z": "Unspecified",
    "REDACTED": "Withheld (OPM redaction)",
}

# Ordered keys for consistent chart rendering.
GS_ORDER = [
    "01",
    "02",
    "03",
    "04",
    "05",
    "06",
    "07",
    "08",
    "09",
    "10",
    "11",
    "12",
    "13",
    "14",
    "15",
    "**",
    "REDACTED",
]
TENURE_ORDER = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "Z", "REDACTED"]

# Age bracket labels. Ticket 2.3.1.3. We key on letter codes A-K/Z (mirroring
# the tenure code scheme) so the three loaders' three different age encodings
# (FWD uppercase string "LESS THAN 20", Mar-2025 mixed-case AGELVLT, Sep-2024
# AGELVL letter code) unify onto one canonical ordering. Only the live FWD
# snapshot currently feeds the chart; the other two loaders get age for free.
AGE_LABELS = {
    "A": "Less than 20",
    "B": "20-24",
    "C": "25-29",
    "D": "30-34",
    "E": "35-39",
    "F": "40-44",
    "G": "45-49",
    "H": "50-54",
    "I": "55-59",
    "J": "60-64",
    "K": "65 or more",
    "Z": "Unspecified",
    "REDACTED": "Withheld (OPM redaction)",
}
AGE_ORDER = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "Z", "REDACTED"]

# FWD/pipe age-bracket strings -> canonical letter code. Uppercased before
# lookup so "Less than 20" (Mar 2025) and "LESS THAN 20" (FWD) both match.
_AGE_STRING_TO_CODE = {
    "LESS THAN 20": "A",
    "20-24": "B",
    "25-29": "C",
    "30-34": "D",
    "35-39": "E",
    "40-44": "F",
    "45-49": "G",
    "50-54": "H",
    "55-59": "I",
    "60-64": "J",
    "65 OR MORE": "K",
    "UNSPECIFIED": "Z",
}


def age_string_to_bucket(age_str):
    """Normalize an FWD/pipe age_bracket / AGELVLT string to a letter code.

    Uppercases first so mixed-case and all-caps forms both match. Returns
    "REDACTED" for the redacted rows in the Mar-2025 file 1, "Z" for
    blank/unknown. Sep-2024 AGELVL letter codes are already A-K/Z and are
    passed through directly by their loader (not via this helper).
    """
    if not age_str:
        return "Z"
    s = age_str.strip().upper()
    if s == "REDACTED":
        return "REDACTED"
    return _AGE_STRING_TO_CODE.get(s, "Z")


# ---------------------------------------------------------------------------
# Cube discovery
# ---------------------------------------------------------------------------


def _list_cube_candidates():
    """Discover all available employment cubes, newest-first.

    Returns a list of dicts with keys: name, snapshot_date, format,
    fact_files, agy_file. fact_files is a list of paths. agy_file is None
    for the denormalized 202503+ releases (no separate DT dimension files).
    """
    if not FEDSCOPE_ROOT.is_dir():
        sys.exit(f"FedScope root not found: {FEDSCOPE_ROOT}")

    candidates = []

    # 202604 and later Employment (OPM's redesigned monthly Federal Workforce
    # Data release: record-level rows, lowercase snake_case headers,
    # `count`=1 per row, numeric `length_of_service_years`, no REDACTED bin).
    # Auto-detect any folder matching the "YYYYMM Employment" pattern that
    # contains a file matching "employment_YYYYMM_*.txt".
    for cube in sorted(FEDSCOPE_ROOT.glob("[0-9][0-9][0-9][0-9][0-9][0-9] Employment")):
        ym_str = cube.name[:6]  # e.g. "202604"
        # The redesigned release uses lowercase employment_*.txt; older
        # quarterly cubes (202503) use a different filename convention
        # (March_2025_Employment_*.txt) and a different schema, so check
        # for the new naming first.
        files = sorted((cube / "Full Data Files").glob(f"employment_{ym_str}_*.txt"))
        if files:
            yyyy, mm = ym_str[:4], ym_str[4:6]
            candidates.append(
                {
                    "name": cube.name,
                    "snapshot_date": f"{yyyy}-{mm}",
                    "release_label": f"OPM Federal Workforce Data (Employment, {yyyy}-{mm})",
                    "format": "fwd_record",
                    "fact_files": files,
                    "agy_file": None,
                }
            )

    # 202503 Employment (legacy quarterly, pipe-delimited, ALL-CAPS short
    # column names, pre-aggregated COUNT)
    cube = FEDSCOPE_ROOT / "202503 Employment"
    if cube.is_dir():
        files = sorted((cube / "Full Data Files").glob("March_2025_Employment_*.txt"))
        if files:
            candidates.append(
                {
                    "name": cube.name,
                    "snapshot_date": "2025-03",
                    "release_label": "OPM FedScope Employment Cube (Mar 2025)",
                    "format": "pipe",
                    "fact_files": files,
                    "agy_file": None,
                }
            )

    # 202409 Employment (legacy quarterly, comma-delimited)
    cube = FEDSCOPE_ROOT / "202409 Employment"
    if cube.is_dir():
        fact = cube / "FACTDATA_SEP2024.TXT"
        agy = cube / "DTagy.txt"
        if fact.is_file():
            candidates.append(
                {
                    "name": cube.name,
                    "snapshot_date": "2024-09",
                    "release_label": "OPM FedScope Employment Cube (Sep 2024)",
                    "format": "comma",
                    "fact_files": [fact],
                    "agy_file": agy if agy.is_file() else None,
                }
            )

    if not candidates:
        sys.exit(f"No usable FedScope cubes under {FEDSCOPE_ROOT}")

    # Newest first.
    candidates.sort(key=lambda c: c["snapshot_date"], reverse=True)
    return candidates


def discover_cube(name=None):
    """Return cube metadata for `name` if given, else the newest available."""
    candidates = _list_cube_candidates()
    if name:
        match = [c for c in candidates if c["name"] == name]
        if not match:
            sys.exit(f"--cube '{name}' did not match any of: {[c['name'] for c in candidates]}")
        return match[0]
    return candidates[0]


# ---------------------------------------------------------------------------
# Subagency name resolution
# ---------------------------------------------------------------------------


def load_agysub_names_from_dimension(agy_file):
    """Sep 2024 layout: AGYSUB -> AGYSUBT from DTagy.txt."""
    names = {}
    with open(agy_file, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            code = row["AGYSUB"]
            label = row["AGYSUBT"]
            # Strip the code prefix from the name: "ST00-SECRETARY..." -> "SECRETARY..."
            if "-" in label:
                label = label.split("-", 1)[1]
            names[code] = label
    return names


# ---------------------------------------------------------------------------
# Tenure bucketing (Mar 2025 release uses numeric years, not letter codes)
# ---------------------------------------------------------------------------


def los_years_to_bucket(los_str):
    """Convert a numeric LOS string (e.g. "0.3", "22.5") to the A-J bucket
    code used by the legacy schema.

    Buckets follow the FedScope LOSLVL dimension exactly:
      A <1, B 1-2, C 3-4, D 5-9, E 10-14, F 15-19, G 20-24, H 25-29,
      I 30-34, J 35+.
    Falls back to Z ("Unspecified") on parse failure.
    """
    if not los_str or los_str.upper() == "REDACTED":
        return "REDACTED" if los_str.upper() == "REDACTED" else "Z"
    try:
        years = float(los_str)
    except ValueError:
        return "Z"
    if years < 1:
        return "A"
    if years < 3:
        return "B"
    if years < 5:
        return "C"
    if years < 10:
        return "D"
    if years < 15:
        return "E"
    if years < 20:
        return "F"
    if years < 25:
        return "G"
    if years < 30:
        return "H"
    if years < 35:
        return "I"
    return "J"


# ---------------------------------------------------------------------------
# Per-row counters
# ---------------------------------------------------------------------------


class Counters:
    """Holds all the aggregation state we need to build the output."""

    def __init__(self):
        self.agency_gs = defaultdict(lambda: defaultdict(int))
        self.agency_tenure = defaultdict(lambda: defaultdict(int))
        self.agency_age = defaultdict(lambda: defaultdict(int))
        self.sub_gs = defaultdict(lambda: defaultdict(int))
        self.sub_tenure = defaultdict(lambda: defaultdict(int))
        self.sub_age = defaultdict(lambda: defaultdict(int))
        self.agency_total = defaultdict(int)
        self.sub_total = defaultdict(int)
        self.subagency_names = {}  # AGYSUB -> AGYSUBT (denormalized cubes only)
        # (merged agency, original FedScope code) -> headcount, for `components`
        self.component_total = defaultdict(int)
        # The sub_* tables are keyed (merged agency, AGYSUB), not AGYSUB alone: a
        # placeholder subagency such as "NA" ("No Data Reported") is not tied to
        # one agency, so the agency has to travel with it.

    def absorb(self, agy, agysub, agysubt, gs_code, tenure_code, age_code, count):
        """Count one record. `agy` is the record's agency code read from the
        cube's agency field (AGY / agency_code / DTagy.txt), never derived from
        the AGYSUB prefix: the Mar 2025 cube has 423 HUD records whose AGYSUB is
        "NA" (NEXT item 116, [internal note, not in this copy])."""
        agency = MERGE_INTO_AGENCY.get(agy, agy)
        if agency not in TARGET_AGENCIES:
            return
        key = (agency, agysub)
        self.component_total[(agency, agy)] += count
        self.agency_gs[agency][gs_code] += count
        self.agency_tenure[agency][tenure_code] += count
        self.agency_age[agency][age_code] += count
        self.agency_total[agency] += count
        self.sub_gs[key][gs_code] += count
        self.sub_tenure[key][tenure_code] += count
        self.sub_age[key][age_code] += count
        self.sub_total[key] += count
        if agysubt:
            self.subagency_names.setdefault(agysub, agysubt)


# ---------------------------------------------------------------------------
# Format-specific FACTDATA loaders
# ---------------------------------------------------------------------------


def load_fwd_record_format(fact_files, counters):
    """OPM Federal Workforce Data (Apr 2026 and later) record-level format.

    Pipe-delimited, lowercase snake_case headers, 64 columns, one row per
    employee (`count` is always 1; we aggregate ourselves). Numeric
    `length_of_service_years`. Grade is the `grade` column; 2-digit GS
    grades like "12" / "07", or letter codes like "F"/"J" for non-GS pay
    plans (TSA SV, Postal PH, Federal Wage WG, etc.). The `pay_plan_code`
    column distinguishes GS from non-GS.
    """
    for path in fact_files:
        print(f"  Processing {path.name}...")
        with open(path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f, delimiter="|", quotechar='"')
            for i, row in enumerate(reader):
                agy = row["agency_code"].strip()
                agysub = row["agency_subelement_code"].strip()
                agysubt = row["agency_subelement"].strip()

                grade = row["grade"].strip()
                pay_plan = row["pay_plan_code"].strip().upper()
                if pay_plan == "GS" and grade and grade.isdigit():
                    gs_code = grade.zfill(2)
                else:
                    # Anything that isn't a numeric GS grade collapses to
                    # the "Non-GS" bin to stay comparable with prior cubes.
                    gs_code = "**"

                tenure_code = los_years_to_bucket(row["length_of_service_years"].strip())
                age_code = age_string_to_bucket(row["age_bracket"].strip())

                # count is always 1 in this record-level format; defensive
                # against future schema where it might be aggregated.
                try:
                    count = int(row["count"])
                except ValueError, KeyError:
                    count = 1

                counters.absorb(agy, agysub, agysubt, gs_code, tenure_code, age_code, count)

                if (i + 1) % 500000 == 0:
                    print(f"    {i + 1:,} rows processed...")


def load_pipe_format(fact_files, counters):
    """March 2025 release: pipe-delimited, denormalized."""
    for path in fact_files:
        print(f"  Processing {path.name}...")
        with open(path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f, delimiter="|", quotechar='"')
            for i, row in enumerate(reader):
                agy = row["AGY"].strip()
                agysub = row["AGYSUB"].strip()
                agysubt = row["AGYSUBT"].strip()

                grd = row["GRD"].strip()
                # GRD is "REDACTED" for ~771k rows in file 1; otherwise either
                # a 2-digit grade like "12" or "**" for non-GS.
                if grd.upper() == "REDACTED":
                    gs_code = "REDACTED"
                elif grd == "":
                    gs_code = "**"
                else:
                    gs_code = grd.zfill(2)

                los_code = los_years_to_bucket(row["LOS"].strip())
                # AGELVLT is a human-readable age band ("Less than 20", "20-24",
                # ..., "65 or more") or "REDACTED" on the redacted rows.
                age_code = age_string_to_bucket(row.get("AGELVLT", "").strip())

                try:
                    count = int(row["COUNT"])
                # NOT A BUG / NOT PYTHON 2. `except ValueError, KeyError:`
                # (comma, no parentheses, no `as`) reads like the Python-2-only
                # `except Exc, var:` form, but this repo runs Python 3.14 (see
                # .python-version), and Python 3.14 legalized this exact syntax
                # via PEP 758: bare comma-separated exception types are now
                # equivalent to `except (ValueError, KeyError):`. It parses and
                # behaves correctly. Multiple agents have flagged this as a
                # Py2/Py3 error; it is not. Do NOT "fix" it unless you also drop
                # the 3.14 pin, in which case wrap the types in parens. Verify
                # with: uv run python3 -c "import ast; ast.parse('try:\n x\nexcept A, B:\n pass')"
                except ValueError, KeyError:
                    count = 0

                counters.absorb(agy, agysub, agysubt, gs_code, los_code, age_code, count)

                if (i + 1) % 500000 == 0:
                    print(f"    {i + 1:,} rows processed...")


def load_comma_format(fact_files, agy_file, counters):
    """Sep 2024 release: comma-delimited, normalized with DT dimension files."""
    if agy_file is None:
        sys.exit("Sep 2024 layout requires DTagy.txt; not found.")

    agysub_names = load_agysub_names_from_dimension(agy_file)
    counters.subagency_names.update(agysub_names)
    # FACTDATA has no agency column; the cube's own DTagy.txt maps AGYSUB -> AGY.
    dtagy = fedscope_agency.load_dtagy(agy_file)

    fact_file = fact_files[0]
    print(f"  Processing {fact_file.name}...")
    with open(fact_file, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for i, row in enumerate(reader):
            agysub = row["AGYSUB"]
            try:
                count = int(row["EMPLOYMENT"])
            # NOT A BUG / NOT PYTHON 2. See the identical note in
            # load_pipe_format above: `except ValueError, KeyError:` without
            # parentheses is valid Python 3.14 syntax (PEP 758), equivalent to
            # `except (ValueError, KeyError):`. This repo pins Python 3.14
            # (.python-version) and always runs via `uv run python3`. Do not
            # "correct" this to Python 2 concerns; it is current, valid Py3.14.
            except ValueError, KeyError:
                count = 0
            # Grade: use PPGRD (real pay-plan+grade, e.g. "GS-13", "GG-13",
            # "FG-13"), NOT GSEGRD. GSEGRD is the GS-*equivalent* grade, which
            # maps non-GS pay plans (GG/FG/CG/GP/...) onto a GS number and so
            # inflates GS counts ~6% above OPM's published GS-only figures.
            # Keeping only the "GS-" prefix reproduces OPM's Sep 2024 published
            # GS-1..GS-15 counts exactly (QA 2026-07-18), matching the
            # pay_plan_code=="GS" filter used by the FWD loader. The cube's PP
            # field is a useless "99" placeholder and cannot be used. Non-GS
            # rows collapse to "**" to stay comparable across releases.
            ppgrd = row.get("PPGRD", "").strip()
            if ppgrd.startswith("GS-"):
                gs_code = ppgrd[3:].zfill(2)
            else:
                gs_code = "**"
            tenure_raw = row["LOSLVL"].strip()
            tenure_code = tenure_raw if tenure_raw else "Z"
            # AGELVL is already an A-K/Z letter code (self-describing, matches
            # AGE_LABELS); use it directly, same as LOSLVL. No DTagelvl.txt read.
            age_raw = row.get("AGELVL", "").strip()
            age_code = age_raw if age_raw else "Z"

            agy = fedscope_agency.comma_agency(agysub, dtagy)
            counters.absorb(agy, agysub, None, gs_code, tenure_code, age_code, count)

            if (i + 1) % 500000 == 0:
                print(f"    {i + 1:,} rows processed...")


# ---------------------------------------------------------------------------
# Output JSON shape (unchanged from prior release so the frontend keeps working)
# ---------------------------------------------------------------------------


def build_distribution(counts, order, labels):
    """Build an ordered distribution array from a counts dict.

    Skips empty bins unless they're load-bearing for the chart hierarchy
    (e.g. always include the GS-N grades even if zero).
    """
    dist = []
    for code in order:
        count = counts.get(code, 0)
        # Always include the GS grades + Non-GS so chart axes don't shift.
        # For tenure bins and REDACTED, skip if zero.
        always_include = code in GS_ORDER and code not in ("Z", "REDACTED")
        if always_include or count > 0:
            dist.append(
                {
                    "code": code,
                    "label": labels.get(code, code),
                    "count": count,
                }
            )
    return dist


def build_output(counters, cube_meta):
    output = {
        "version": "1.1.0",
        "created": datetime.now().isoformat(),
        "source": cube_meta["release_label"],
        "snapshot_date": cube_meta["snapshot_date"],
        "description": "GS grade, tenure, and age distributions by agency and subagency",
        "agencies": {},
    }

    for agency_code in sorted(TARGET_AGENCIES):
        total = counters.agency_total.get(agency_code, 0)

        gs_dist = build_distribution(counters.agency_gs.get(agency_code, {}), GS_ORDER, GS_LABELS)
        tenure_dist = build_distribution(
            counters.agency_tenure.get(agency_code, {}), TENURE_ORDER, TENURE_LABELS
        )
        age_dist = build_distribution(
            counters.agency_age.get(agency_code, {}), AGE_ORDER, AGE_LABELS
        )

        subagencies = {}
        for key, gs_counts in counters.sub_gs.items():
            sub_agency, agysub = key
            if sub_agency != agency_code:
                continue
            sub_name = counters.subagency_names.get(agysub, agysub)
            subagencies[agysub] = {
                "code": agysub,
                "name": sub_name,
                "total_employees": counters.sub_total.get(key, 0),
                "gs_distribution": build_distribution(gs_counts, GS_ORDER, GS_LABELS),
                "tenure_distribution": build_distribution(
                    counters.sub_tenure.get(key, {}), TENURE_ORDER, TENURE_LABELS
                ),
                "age_distribution": build_distribution(
                    counters.sub_age.get(key, {}), AGE_ORDER, AGE_LABELS
                ),
            }

        entry = {
            "code": agency_code,
            "name": TARGET_AGENCIES[agency_code],
            "total_employees": total,
            "subagency_count": len(subagencies),
            "gs_distribution": gs_dist,
            "tenure_distribution": tenure_dist,
            "age_distribution": age_dist,
            "subagencies": subagencies,
        }
        # Agencies assembled from several FedScope codes (Defense) list each
        # code's headcount so the combined total stays inspectable.
        codes = sorted(raw for (merged, raw) in counters.component_total if merged == agency_code)
        if len(codes) > 1:
            entry["fedscope_codes"] = codes
            entry["components"] = [
                {
                    "code": raw,
                    "name": COMPONENT_NAMES.get(raw, raw),
                    "total_employees": counters.component_total[(agency_code, raw)],
                }
                for raw in codes
            ]
        output["agencies"][agency_code] = entry

    return output


# ---------------------------------------------------------------------------
# Entrypoint
# ---------------------------------------------------------------------------


def main():
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--cube",
        help="Cube folder name (e.g. '202409 Employment'); default = newest discovered",
    )
    ap.add_argument("--out", help="Output JSON path; default = data/fedscope_demographics.json")
    args = ap.parse_args()

    print("=" * 60)
    print("FedScope Demographics Extraction (GS Grade + Tenure)")
    print("=" * 60)

    cube_meta = discover_cube(args.cube)
    print(
        f"Using cube: {cube_meta['name']}  (snapshot {cube_meta['snapshot_date']}, format {cube_meta['format']})"
    )

    counters = Counters()
    if cube_meta["format"] == "fwd_record":
        load_fwd_record_format(cube_meta["fact_files"], counters)
    elif cube_meta["format"] == "pipe":
        load_pipe_format(cube_meta["fact_files"], counters)
    elif cube_meta["format"] == "comma":
        load_comma_format(cube_meta["fact_files"], cube_meta["agy_file"], counters)
    else:
        sys.exit(f"Unknown cube format: {cube_meta['format']}")

    print(
        f"  Done. {sum(counters.agency_total.values()):,} employees across {len(counters.agency_total)} target agencies."
    )

    output = build_output(counters, cube_meta)

    out_path = Path(args.out) if args.out else OUTPUT_FILE
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2)
    print(f"\nOutput written to {out_path}")

    print("\n" + "=" * 60)
    for code in sorted(TARGET_AGENCIES):
        data = output["agencies"].get(code, {})
        total = data.get("total_employees", 0)
        n_sub = data.get("subagency_count", 0)
        print(f"\n{TARGET_AGENCIES[code]} ({code}): {total:,} employees, {n_sub} subagencies")
        gs = sorted(data.get("gs_distribution", []), key=lambda x: x["count"], reverse=True)[:3]
        for g in gs:
            pct = round(g["count"] / total * 100, 1) if total else 0
            print(f"  {g['label']}: {g['count']:,} ({pct}%)")


if __name__ == "__main__":
    main()
