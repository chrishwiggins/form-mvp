#!/usr/bin/env python3
"""
Download and process Plum Book CSV data from OPM.

Downloads both current (Trump II) and Biden archive CSVs, strips PII,
maps agencies to the 24 CFO Act agency keys (data/cfo_act_agencies.json), and generates two JSON files:
  - data/plum_book_current.json: per-agency position counts (current snapshot)
  - data/plum_book_comparison.json: Biden vs current deltas

Usage:
    python3 scripts/fetch_plum_book.py
"""

import csv
import html
import io
import json
import re
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
SOURCE_DIR = DATA_DIR / "source"

CURRENT_URL = "https://escs.opm.gov/escs-net/api/pbpub/download-data"
BIDEN_URL = (
    "https://www.opm.gov/about-us/open-government/plum-reporting/"
    "plum-archive/plum-archive-biden-administration.csv"
)

# Map Plum Book AgencyName values to our agency keys: the 24 CFO Act agencies,
# read from the canonical data/cfo_act_agencies.json (`plum_names`), never a
# private list here (plan [internal note, not in this copy], batch B3, 2026-10-04).
# Defense is fragmented across OSD + service branches. DATA.66 (2026-08-26):
# the July 2026 ESCS export files OSD under the department's new secondary
# name, OFFICE OF THE SECRETARY OF WAR; the canonical file lists it under
# defense. Without it Defense lost 781 rows and showed a net DECREASE that was
# purely a naming change. Agency inspector-general offices are separate
# AgencyName values in the export ("... OFFICE OF THE INSPECTOR GENERAL") and
# stay unmapped, as they always have been.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import cfo_act  # noqa: E402

AGENCY_MAP = {name: a["key"] for a in cfo_act.load() for name in a["plum_names"]}
AGENCY_SET = (
    "The 24 CFO Act agencies (31 U.S.C. 901(b)); agency keys and the ESCS agency names that roll "
    "up to each come from data/cfo_act_agencies.json (plum_names). Agencies outside the 24, and "
    "agency inspector-general offices (separate ESCS agencies), are not counted. Extended from 15 "
    "agencies to the 24 on 2026-10-04 (plan [internal note, not in this copy], batch B3); the 15 already "
    "shown are unchanged ([internal script, not in this copy])."
)

# Columns that contain PII and must not appear in output. "Individual Unique ID"
# (added to the export by 2026-09-29) identifies a PERSON across positions, so it
# is treated as PII too.
PII_COLUMNS = {"IncumbentFirstName", "IncumbentLastName", "IndividualUniqueId"}

# The ESCS export changed its header row between the 2026-07-18 pull and the
# 2026-09-29 pull (verified by downloading both): "AgencyName" became "Agency",
# "PositionStatus" became "Position Status", and so on, a person-ID column was
# added, dates went from "5/26/2022 12:00:00 AM" to "05/26/2022", and a departed
# incumbent is now PositionStatus "Historical" instead of "Filled" with a vacate
# date. normalize_export_columns() maps the new form onto the legacy names every
# builder here reads, so one resolver handles both files.
NEW_TO_LEGACY_COLUMNS = {
    "Agency": "AgencyName",
    "Organization": "OrganizationName",
    "Position Title": "PositionTitle",
    "Position Status": "PositionStatus",
    "Appointment Type": "AppointmentTypeDescription",
    "Expiration Date": "ExpirationDate",
    "Level, Grade, or Pay": "LevelGradePay",
    "Duty Location": "Location",
    "First Name": "IncumbentFirstName",
    "Last Name": "IncumbentLastName",
    "Individual Unique ID": "IndividualUniqueId",
    "Pay Plan": "PaymentPlanDescription",
    "Tenure": "Tenure",
    "Begin Date": "IncumbentBeginDate",
    "Vacate Date": "IncumbentVacateDate",
}


def normalize_export_columns(rows):
    """Return rows in the legacy (July 2026) column names and status vocabulary.

    Legacy-schema rows pass through unchanged. New-schema rows are renamed per
    NEW_TO_LEGACY_COLUMNS, and "Historical" (an incumbency that has ended) is
    mapped to the legacy "Filled" + IncumbentVacateDate form. In the 2026-09-29
    pull every Historical row carried a vacate date and no Filled row did; the
    assert keeps that true, because a Historical row WITHOUT a vacate date would
    be misread as a current incumbent.
    """
    if not rows or "AgencyName" in rows[0]:
        return rows
    out = []
    for r in rows:
        n = {NEW_TO_LEGACY_COLUMNS.get(k, k): v for k, v in r.items()}
        if (n.get("PositionStatus") or "").strip().upper() == "HISTORICAL":
            assert (n.get("IncumbentVacateDate") or "").strip(), (
                "Historical row without a vacate date; the status mapping needs review"
            )
            n["PositionStatus"] = "Filled"
        out.append(n)
    return out


# Retrieval date of the cached current export. [internal script, not in this copy] writes
# the sidecar below when it installs a fresh pull; without it, the 2026-07-18
# pull that shipped first is assumed.
CURRENT_META = SOURCE_DIR / "plum_book_current.meta.json"
DEFAULT_RETRIEVED = "2026-07-18"


def current_retrieved_date():
    try:
        return json.loads(CURRENT_META.read_text())["retrieved"]
    except FileNotFoundError, KeyError, json.JSONDecodeError:
        return DEFAULT_RETRIEVED


# Identify honestly (2026-11-09). If the site
# refuses this label, the download fails with an HTTP error: do not change
# the label to look like a browser; stop and ask the maintainer.
HEADERS = {"User-Agent": "FORM research (form-research.org; hello@form-research.org)"}


def download_csv(url, label):
    """Download a CSV and return rows as list of dicts, stripping BOM.
    Uses cached file in data/source/ if it exists (OPM servers can be flaky).
    """
    fname = "plum_book_current.csv" if "download-data" in url else "plum_book_biden.csv"
    cached = SOURCE_DIR / fname

    if cached.exists():
        print(f"Using cached {label} from data/source/{fname}")
        raw = cached.read_bytes()
    else:
        print(f"Downloading {label}...")
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, timeout=120) as resp:
            raw = resp.read()
        SOURCE_DIR.mkdir(parents=True, exist_ok=True)
        cached.write_bytes(raw)
        print(f"  Saved raw CSV to data/source/{fname}")

    # Strip UTF-8 BOM if present
    if raw[:3] == b"\xef\xbb\xbf":
        raw = raw[3:]

    text = raw.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    rows = normalize_export_columns(list(reader))
    print(f"  {len(rows)} rows loaded")

    return rows


def normalize_whitespace(s):
    """Collapse runs of whitespace to single spaces, strip; also unescape HTML
    entities the export sometimes carries ("&AMP;" for "&"), which otherwise
    split one bureau into two across snapshots (DATA.66 VQA, 2026-08-26)."""
    if not s:
        return ""
    return " ".join(html.unescape(s.replace("&AMP;", "&")).split())


def map_agency(agency_name):
    """Map a Plum Book AgencyName to our agency key, or None."""
    name = normalize_whitespace(agency_name).upper()
    return AGENCY_MAP.get(name)


_WAR_RE = re.compile(r"\bOF WAR\b")
_DOW_RE = re.compile(r"\bDOW\b")  # the acronym form: "DOW HUMAN RESOURCES ACTIVITY"


def canonical_org_name(agency_key, org):
    """DATA.66 follow-up (2026-08-26 VQA): the July 2026 export names Defense bureaus
    under the department's 2025 secondary name ("OFFICE OF THE SECRETARY OF WAR",
    "DEPARTMENT OF WAR EDUCATION ACTIVITY"); the Jan 2025 baseline has them as
    "... OF DEFENSE". Left as is, the bureau-level comparison showed 30 bureaus
    disappearing and 30 appearing, all the same offices. Bureau keys use the
    Defense-era form so the two snapshots line up; the page says so. "WARFARE"
    (Naval Air Warfare Center) is untouched by the word-boundary match."""
    if agency_key == "defense":
        return _DOW_RE.sub("DOD", _WAR_RE.sub("OF DEFENSE", org))
    return org


# DATA.87 (2026-12-08): titles that cover several jobs, with how many. Every
# other title is one job. A title with a Senate-confirmed entry is here only if
# the current directory (2026-09-29), the January 2025 archive and the July 2025
# capture all list this many entries; [internal script, not in this copy] shows
# the comparison. It is a fixed list so that a refresh cannot turn several jobs
# back into one because a departure left no vacancy listed. Names are upper case.
SHARED_TITLES = {
    (
        "defense",
        "OFFICE OF THE DIRECTOR OF ADMINISTRATION AND MANAGEMENT",
        "MILITARY COMMISSION APPELLATE JUDGE",
    ): 2,
    ("defense", "OFFICE OF THE GENERAL COUNSEL", "GENERAL COUNSEL"): 3,
    (
        "defense",
        "UNITED STATES COURT OF APPEALS FOR THE ARMED FORCES",
        "ASSOCIATE JUDGE, UNITED STATES COURT OF APPEALS FOR THE ARMED FORCES",
    ): 4,
    (
        "doj",
        "FOREIGN CLAIMS SETTLEMENT COMMISSION",
        "FOREIGN CLAIMS SETTLEMENT COMMISSION MEMBER",
    ): 2,
    ("doj", "UNITED STATES PAROLE COMMISSION", "PAROLE COMMISSIONER"): 4,
    ("ssa", "OFFICE OF THE COMMISSIONER", "MEMBER, SOCIAL SECURITY ADVISORY BOARD"): 3,
    ("transportation", "IMMEDIATE OFFICE OF THE ADMINISTRATOR", "ADMINISTRATOR"): 7,
}


SHARED_RULE = (
    f"{len(SHARED_TITLES)} titles cover several jobs each and count once per current incumbent "
    "and once per listed vacancy (DATA.87, 2026-12-08): "
    + "; ".join(f"{title} ({agency}, {n})" for (agency, _, title), n in SHARED_TITLES.items())
    + "."
)


def shared_entries(current, vacant):
    """One (row, status) per person now in a shared title and per listed vacancy."""
    people = {}
    for n, r in enumerate(current):
        name = (r.get("IncumbentFirstName"), r.get("IncumbentLastName"))
        people[name if any(name) else n] = r
    return [(r, "Filled") for r in people.values()] + [(r, "Vacant") for r in vacant]


def resolve_positions(rows):
    """Collapse incumbency rows to unique positions with one resolved status.

    DATA.66 (2026-08-26): under the PLUM Act the ESCS export carries one row per
    INCUMBENCY (everyone who held a position during the administration), not one
    per position: the July 2026 export had 15,777 rows for 9,561 positions, one
    position with 48 rows. Counting rows as positions inflated the tracked-15
    total to 10,277 (a +38% "increase" over the Biden baseline) when the like-
    for-like figure is 6,022. The Biden archive has the same shape (21,312 rows,
    10,452 positions). One rule for every file:

      key    = (agency, organization, position title), whitespace-normalized
      Filled = some row is Filled with no IncumbentVacateDate (a current
               incumbent); files without that column treat any Filled row as
               current (the April 2025 capture)
      Vacant = otherwise, some row is marked Vacant
      Vacated = otherwise: every incumbent has left and no vacancy is listed.
               OPM's PLUM guidance requires agencies to report vacant policy
               and supporting positions; a position with no current incumbent
               and no vacancy listing is therefore not currently listed, for
               ANY type. The Schedule C rule (the position ceases to exist
               when vacated) is one mechanism; for the tracked-15 in July 2026
               the 779 vacated positions are 520 SC and 259 other types (178
               CA, 40 NA, 18 TA, 11 XS, 10 PAS, 1 PA, 1 EA), whose reason for
               having no vacancy listing is not established. Counted
               separately as `vacated`, never in total_positions; the page and
               the JSON say so.

    The titles in SHARED_TITLES are several jobs each: one per current
    incumbent and one per listed vacancy (DATA.87).

    Returns a list of dicts: agency_key, org, title, type, status.
    """
    groups = {}
    for row in rows:
        agency_key = map_agency(row.get("AgencyName", ""))
        if not agency_key:
            continue
        key = (
            agency_key,
            canonical_org_name(
                agency_key,
                normalize_whitespace(row.get("OrganizationName", "UNKNOWN")) or "UNKNOWN",
            ),
            canonical_org_name(agency_key, normalize_whitespace(row.get("PositionTitle", ""))),
        )
        groups.setdefault(key, []).append(row)

    has_vacate_col = bool(rows) and "IncumbentVacateDate" in rows[0]
    positions = []
    for (agency_key, org, title), grp in groups.items():
        current = [
            r
            for r in grp
            if normalize_whitespace(r.get("PositionStatus", "")).upper() == "FILLED"
            and (not has_vacate_col or not normalize_whitespace(r.get("IncumbentVacateDate", "")))
        ]
        vacant = [
            r for r in grp if normalize_whitespace(r.get("PositionStatus", "")).upper() == "VACANT"
        ]
        jobs = SHARED_TITLES.get((agency_key, org.upper(), title.upper()))
        if jobs and (current or vacant):
            picks = shared_entries(current, vacant)
            if len(picks) != jobs:
                print(
                    f"  CHECK SHARED_TITLES: {title} ({agency_key}) lists {len(picks)} jobs, expected {jobs}"
                )
        elif current:
            picks = [(current[-1], "Filled")]
        elif vacant:
            picks = [(vacant[-1], "Vacant")]
        else:
            picks = [(grp[-1], "Vacated")]
        for pick, status in picks:
            positions.append(
                {
                    "agency_key": agency_key,
                    "org": org,
                    "title": title,
                    "type": normalize_whitespace(pick.get("AppointmentTypeDescription", "OTHER"))
                    or "OTHER",
                    "status": status,
                }
            )
    return positions


def aggregate_positions(rows):
    """
    Aggregate rows into per-agency, per-org position counts over UNIQUE
    positions (see resolve_positions). total_positions = Filled + Vacant, the
    positions currently listed; vacated is carried separately.
    Returns dict keyed by agency_key.
    """
    agencies: dict[str, Any] = defaultdict(
        lambda: {
            "total_positions": 0,
            "filled": 0,
            "vacant": 0,
            "by_type": defaultdict(int),
            # Vacant positions by appointment type, so a page can split the
            # vacancy rate by type (e.g. career CA vs the rest).
            "vacant_by_type": defaultdict(int),
            "organizations": defaultdict(
                lambda: {
                    "total": 0,
                    "filled": 0,
                    "vacant": 0,
                    "by_type": defaultdict(int),
                }
            ),
        }
    )

    skipped = defaultdict(int)
    for row in rows:
        if not map_agency(row.get("AgencyName", "")):
            skipped[normalize_whitespace(row.get("AgencyName", "UNKNOWN"))] += 1

    for pos in resolve_positions(rows):
        a = agencies[pos["agency_key"]]
        a.setdefault("vacated", 0)
        o = a["organizations"][pos["org"]]
        o.setdefault("vacated", 0)

        if pos["status"] == "Vacated":
            a["vacated"] += 1
            o["vacated"] += 1
            continue

        a["total_positions"] += 1
        a["by_type"][pos["type"]] += 1
        o["total"] += 1
        o["by_type"][pos["type"]] += 1
        if pos["status"] == "Filled":
            a["filled"] += 1
            o["filled"] += 1
        else:
            a["vacant"] += 1
            a["vacant_by_type"][pos["type"]] += 1
            o["vacant"] += 1

    if skipped:
        print("\n  Skipped agencies not among the 24 CFO Act agencies:")
        for name, count in sorted(skipped.items(), key=lambda x: -x[1]):
            print(f"    {name}: {count} rows")

    return agencies


def defaultdict_to_dict(d):
    """Recursively convert defaultdicts to regular dicts for JSON serialization."""
    if isinstance(d, defaultdict):
        d = dict(d)
    if isinstance(d, dict):
        return {k: defaultdict_to_dict(v) for k, v in d.items()}
    return d


def build_comparison(current_agg, biden_agg):
    """
    Build per-agency comparison between Biden and current Plum Book.
    Computes positions added/dropped, vacancy changes, and type shifts.
    """
    all_keys = sorted(set(list(current_agg.keys()) + list(biden_agg.keys())))
    comparison = {}

    for key in all_keys:
        cur = current_agg.get(key, {})
        bid = biden_agg.get(key, {})

        cur_total = cur.get("total_positions", 0)
        bid_total = bid.get("total_positions", 0)

        cur_orgs = set(cur.get("organizations", {}).keys())
        bid_orgs = set(bid.get("organizations", {}).keys())

        # Count positions in orgs that are only in one dataset
        positions_in_dropped_orgs = sum(
            bid["organizations"][o]["total"]
            for o in (bid_orgs - cur_orgs)
            if "organizations" in bid
        )
        positions_in_added_orgs = sum(
            cur["organizations"][o]["total"]
            for o in (cur_orgs - bid_orgs)
            if "organizations" in cur
        )

        # Type shift analysis: compare appointment type distributions
        cur_types = cur.get("by_type", {})
        bid_types = bid.get("by_type", {})

        # DATA.76: OPM's legend (plum-reporting/data-information) defines NA
        # as Noncareer Appointment, i.e. political; it was left out before.
        political_types = {"PAS", "PA", "SC", "NA"}
        career_types = {"CA", "XS"}

        cur_political = sum(cur_types.get(t, 0) for t in political_types)
        bid_political = sum(bid_types.get(t, 0) for t in political_types)
        cur_career = sum(cur_types.get(t, 0) for t in career_types)
        bid_career = sum(bid_types.get(t, 0) for t in career_types)

        # Per-org deltas for shared orgs
        org_deltas = {}
        for org in sorted(cur_orgs | bid_orgs):
            c = cur.get("organizations", {}).get(org, {})
            b = bid.get("organizations", {}).get(org, {})
            org_deltas[org] = {
                "current_total": c.get("total", 0),
                "biden_total": b.get("total", 0),
                "current_vacant": c.get("vacant", 0),
                "biden_vacant": b.get("vacant", 0),
                "net_change": c.get("total", 0) - b.get("total", 0),
            }

        comparison[key] = {
            "biden_positions": bid_total,
            "biden_term_union_positions": bid_total + bid.get("vacated", 0),
            "current_positions": cur_total,
            "current_vacated": cur.get("vacated", 0),
            "net_change": cur_total - bid_total,
            "positions_in_dropped_orgs": positions_in_dropped_orgs,
            "positions_in_added_orgs": positions_in_added_orgs,
            "vacancies_biden": bid.get("vacant", 0),
            "vacancies_current": cur.get("vacant", 0),
            "political_biden": bid_political,
            "political_current": cur_political,
            "career_biden": bid_career,
            "career_current": cur_career,
            "organizations": org_deltas,
        }

    return comparison


def selftest():
    """Synthetic rows through resolve_positions and aggregate_positions.

    Pins the DATA.66 rule so the rows-as-positions bug cannot return unnoticed:
    six rows describe four positions with every status case, including the
    'current incumbent AND an old vacant row' case (Filled wins) and the
    OSD-as-War and &AMP; normalizations. Run: fetch_plum_book.py --selftest
    (a test in the full repository invokes it).
    """

    def row(agency, org, title, status, typ, vacate="", begin="1/1/2025 0:00"):
        return {
            "AgencyName": agency,
            "OrganizationName": org,
            "PositionTitle": title,
            "PositionStatus": status,
            "AppointmentTypeDescription": typ,
            "IncumbentBeginDate": begin,
            "IncumbentVacateDate": vacate,
        }

    S = "DEPARTMENT OF STATE"
    rows = [
        # P1: two departed incumbents, then listed vacant -> Vacant
        row(S, "BUREAU A", "DIRECTOR", "Filled", "NA", vacate="3/1/2025 0:00"),
        row(S, "BUREAU A", "DIRECTOR", "Filled", "NA", vacate="9/1/2025 0:00"),
        row(S, "BUREAU A", "DIRECTOR", "Vacant", "NA"),
        # P2: an old vacant row AND a current incumbent -> Filled
        row(S, "BUREAU A", "DEPUTY", "Vacant", "SC"),
        row(S, "BUREAU A", "DEPUTY", "Filled", "SC"),
        # P3: every incumbent gone, no vacancy listed -> Vacated (excluded)
        row(S, "BUREAU B", "ADVISOR", "Filled", "SC", vacate="6/1/2025 0:00"),
        # P4: single current incumbent; org name carries an entity and extra spaces
        row(S, "BUREAU  C &AMP; D", "CHIEF", "Filled", "CA"),
        # P5: OSD under the 2025 name, bureau in War form -> defense, Defense-era key
        row(
            "OFFICE OF THE SECRETARY OF WAR",
            "OFFICE OF THE SECRETARY OF WAR",
            "COUNSEL",
            "Filled",
            "NA",
        ),
        # Untracked agency: dropped
        row("SMITHSONIAN INSTITUTION", "X", "Y", "Filled", "CA"),
        # An agency's own inspector general is a separate export agency: dropped
        row("DEPARTMENT OF THE INTERIOR OFFICE OF THE INSPECTOR GENERAL", "X", "Y", "Filled", "CA"),
    ]
    # B3 (2026-10-04): the map is exactly the 24 CFO Act agencies.
    assert sorted(set(AGENCY_MAP.values())) == sorted(cfo_act.order()), "AGENCY_MAP != the 24"
    assert map_agency("Department of the Interior") == "interior"
    assert map_agency("SOCIAL SECURITY ADMINISTRATION") == "ssa"
    pos = resolve_positions(rows)
    by = {(p["agency_key"], p["org"], p["title"]): p for p in pos}
    assert len(pos) == 5, f"expected 5 unique positions, got {len(pos)}"
    assert by[("state", "BUREAU A", "DIRECTOR")]["status"] == "Vacant"
    assert by[("state", "BUREAU A", "DEPUTY")]["status"] == "Filled"
    assert by[("state", "BUREAU B", "ADVISOR")]["status"] == "Vacated"
    assert by[("state", "BUREAU C & D", "CHIEF")]["status"] == "Filled"
    assert by[("defense", "OFFICE OF THE SECRETARY OF DEFENSE", "COUNSEL")]["status"] == "Filled"
    agg = defaultdict_to_dict(aggregate_positions(rows))
    st = agg["state"]
    assert (
        st["total_positions"] == 3
        and st["filled"] == 2
        and st["vacant"] == 1
        and st["vacated"] == 1
    ), st
    assert st["by_type"] == {"NA": 1, "SC": 1, "CA": 1}, st["by_type"]
    assert (
        st["organizations"]["BUREAU B"]["total"] == 0
        and st["organizations"]["BUREAU B"]["vacated"] == 1
    )
    assert agg["defense"]["total_positions"] == 1
    # No-vacate-date column (the April 2025 capture): any Filled row is current.
    old_rows = [{k: v for k, v in r.items() if k != "IncumbentVacateDate"} for r in rows]
    old = {
        (p["agency_key"], p["org"], p["title"]): p["status"] for p in resolve_positions(old_rows)
    }
    assert old[("state", "BUREAU B", "ADVISOR")] == "Filled"
    # DATA.87: a shared title is one job per current person and per vacancy.
    T, OFFICE = "DEPARTMENT OF TRANSPORTATION", "IMMEDIATE OFFICE OF THE ADMINISTRATOR"
    shared = [
        {**row(T, OFFICE, "Administrator", "Filled", "PAS"), "IncumbentLastName": name}
        for name in ("A", "B", "C", "D", "E", "E")  # E is listed twice: one person
    ]
    shared.append(row(T, OFFICE, "Administrator", "Filled", "PAS", vacate="3/1/2025 0:00"))
    shared += [row(T, OFFICE, "Administrator", "Vacant", t) for t in ("PAS", "PA")]
    got = defaultdict_to_dict(aggregate_positions(shared))["transportation"]
    assert (got["filled"], got["vacant"], got["by_type"]) == (5, 2, {"PAS": 6, "PA": 1}), got
    # New export schema (2026-09-29): renamed headers, "Historical" status.
    legacy_to_new = {v: k for k, v in NEW_TO_LEGACY_COLUMNS.items()}
    new_rows = []
    for r in rows:
        n = {legacy_to_new.get(k, k): v for k, v in r.items()}
        if n["Position Status"] == "Filled" and n["Vacate Date"]:
            n["Position Status"] = "Historical"
        new_rows.append(n)
    renamed = defaultdict_to_dict(aggregate_positions(normalize_export_columns(new_rows)))
    assert renamed == agg, "new-schema export must aggregate identically to the legacy form"
    print(
        "selftest OK: AGENCY_MAP covers the 24 CFO Act agencies; 5 positions, statuses "
        "Vacant/Filled/Vacated/Filled/Filled, state total 3 (2 filled, 1 vacant, 1 vacated), "
        "OSD-as-War and &AMP; normalized, inspector-general rows dropped"
    )


def main():
    if "--selftest" in sys.argv:
        selftest()
        return
    # Download both CSVs
    current_rows = download_csv(CURRENT_URL, "current Plum Book")
    biden_rows = download_csv(BIDEN_URL, "Biden archive")

    # Verify no PII leaks into output
    for rows, label in [(current_rows, "current"), (biden_rows, "biden")]:
        sample = rows[0] if rows else {}
        pii_found = PII_COLUMNS & set(sample.keys())
        if pii_found:
            print(f"  PII columns found in {label}: {pii_found} (will be excluded from output)")

    # Aggregate current positions
    print("\nProcessing current Plum Book...")
    current_agg = aggregate_positions(current_rows)

    # Biden archive: same resolver. Positions with an incumbent at the end of
    # the term or listed vacant are the Jan 2025 snapshot; positions whose
    # incumbents had all departed (mostly Schedule C, which ceases to exist when
    # vacated) are carried as `vacated`; total_positions + vacated is the union
    # of everything that existed at any point in 2021-2025.
    print("\nProcessing Biden archive...")
    biden_agg = aggregate_positions(biden_rows)

    # The ESCS Plum Book is a LIVE, continuously-updated system: the export
    # has no OPM-published snapshot date. So we label the current data by the
    # date WE retrieved it, not by a fictitious OPM snapshot. The date comes
    # from data/source/plum_book_current.meta.json, written by
    # [internal script, not in this copy] when it installs a fresh pull;
    # a cached CSV is otherwise reused as-is. Format: ISO date; UI renders it as
    # "as retrieved <date>".
    RETRIEVED = current_retrieved_date()

    # Share of vacated positions that are Schedule C, computed from this pull
    # (was hardcoded as "two-thirds": true for July 2026 at 520 of 779, 67%,
    # but 1,145 of 1,593, 72%, by September 2026).
    _vacated = [p for p in resolve_positions(current_rows) if p["status"] == "Vacated"]
    _vac_sc = sum(1 for p in _vacated if p["type"] == "SC")
    VACATED_SC = (
        f"{_vac_sc:,} of {len(_vacated):,} ({round(100 * _vac_sc / len(_vacated))}%)"
        if _vacated
        else "none"
    )

    # Build current JSON
    current_output = {
        "source": "OPM Plum Book (ESCS API)",
        "as_of": RETRIEVED,
        "as_of_note": "Live ESCS export; date is when FORM retrieved it, not an OPM-stamped snapshot",
        "description": "Political appointment and career senior positions by agency (unique positions; see counting_rule)",
        "agency_set": AGENCY_SET,
        "regenerate": "uv run python3 scripts/fetch_plum_book.py (reads the cached data/source/plum_book_current.csv and plum_book_biden.csv)",
        "counting_rule": (
            "One row per INCUMBENCY in the ESCS export; total_positions counts unique "
            "(agency, organization, title) positions that are Filled (current incumbent) or "
            "Vacant (listed vacant); vacated counts positions with no current incumbent and "
            "no vacancy listed (OPM requires vacancies to be listed, so these are not "
            f"currently listed positions; {VACATED_SC} are Schedule C, which ceases to "
            "exist when vacated; the rest are of unestablished cause). OSD appears as OFFICE OF "
            "THE SECRETARY OF WAR in this export and is mapped to defense; Defense bureau "
            "names are keyed in the Defense-era form. Fixed 2026-08-26 (DATA.66). " + SHARED_RULE
        ),
        "agencies": defaultdict_to_dict(current_agg),
    }

    # Build comparison JSON
    comparison_output = {
        "source": "OPM Plum Book comparison: Biden archive vs current",
        "agency_set": AGENCY_SET,
        "regenerate": "uv run python3 scripts/fetch_plum_book.py (reads the cached data/source/plum_book_current.csv and plum_book_biden.csv)",
        "current_as_of": RETRIEVED,
        "current_as_of_note": "Live ESCS export; date is when FORM retrieved it, not an OPM-stamped snapshot",
        "biden_archive": (
            "Jan 2025 snapshot derived from OPM's Biden-administration PLUM archive: "
            "unique positions with an incumbent at the end of the term plus positions "
            "listed vacant. biden_term_union_positions adds positions whose incumbents had "
            "all departed with no vacancy listed (mostly Schedule C, which ceases to exist "
            "when vacated): every position that existed at any point in 2021-2025."
        ),
        "counting_rule": (
            "One row per INCUMBENCY in the ESCS export; counts are over unique "
            "(agency, organization, title) positions with status resolved as Filled "
            "(current incumbent), Vacant (listed vacant) or Vacated (no current incumbent "
            "and no vacancy listed; OPM requires vacancies to be listed, so these are not "
            "currently listed positions; carried as current_vacated per agency, "
            f"{VACATED_SC} Schedule C, the rest of unestablished cause). Fixed 2026-08-26 (DATA.66); "
            "earlier files counted rows, which overstated the current side by 62% relative "
            "to unique positions (71% relative to listed positions). " + SHARED_RULE
        ),
        "type_rule": (
            "political_* = PAS + PA + SC + NA (presidential appointees with and "
            "without Senate confirmation, Schedule C, noncareer); career_* = CA + XS "
            "(career appointments, appointments excepted by statute). Codes per OPM's "
            "legend at https://www.opm.gov/about-us/open-government/plum-reporting/"
            "data-information/. NA added 2026-11-21 (DATA.76)."
        ),
        "agencies": build_comparison(
            defaultdict_to_dict(current_agg),
            defaultdict_to_dict(biden_agg),
        ),
    }

    # Write output files
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    current_path = DATA_DIR / "plum_book_current.json"
    with open(current_path, "w") as f:
        json.dump(current_output, f, indent=2)
    print(f"\nWrote {current_path}")

    comparison_path = DATA_DIR / "plum_book_comparison.json"
    with open(comparison_path, "w") as f:
        json.dump(comparison_output, f, indent=2)
    print(f"Wrote {comparison_path}")

    # Summary
    print("\n=== Summary ===")
    print(
        f"Current: {sum(a['total_positions'] for a in current_agg.values())} positions across {len(current_agg)} agencies"
    )
    print(
        f"Biden (deduped): {sum(a['total_positions'] for a in biden_agg.values())} positions across {len(biden_agg)} agencies"
    )
    for key in sorted(current_agg.keys()):
        c = current_agg[key]
        b = biden_agg.get(key, {})
        vacancy_pct = (c["vacant"] / c["total_positions"] * 100) if c["total_positions"] else 0
        print(
            f"  {key:15s}: {c['total_positions']:5d} positions ({c['vacant']:4d} vacant, {vacancy_pct:5.1f}%)  Biden: {b.get('total_positions', 0):5d}"
        )

    # PII check
    print("\n=== PII Check ===")
    for path in [current_path, comparison_path]:
        content = path.read_text()
        for col in PII_COLUMNS:
            if col in content:
                print(f"  WARNING: {col} found in {path.name}!")
                sys.exit(1)
    print("  No PII detected in output files")


if __name__ == "__main__":
    main()
