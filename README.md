# FORM (source-available local edition)

FORM is a static website that presents public U.S. federal workforce and
contract-spending data. This repository is a source-available local edition
of FORM, free for non-commercial use under CC BY-NC 4.0: a clean,
self-contained copy of the pages FORM shows the public. It runs entirely on your machine with one
command, no login, no cloud account, no database, no secrets.

Use of this repository constitutes acceptance of the terms of use for
the FORM website: https://form-research.org/tos

## Quick start

```
git clone https://github.com/chrishwiggins/form-mvp.git
cd form-mvp
make
```

`make` starts a static file server (Python standard library only) and prints a
local URL. Open it in a browser. Every page reads its data from `data/`. Chart.js
is vendored under `js/vendor/`; d3 and html2canvas load from the jsDelivr CDN, so
the charts that use them need a network connection.

The only requirement to *run* the site is `python3`. The data-regeneration
pipelines (below) additionally need [`uv`](https://docs.astral.sh/uv/) and
Python 3.14 (pinned in `.python-version`).

To hand the site to an AI agent instead, use the "Set up with your AI agent"
button in the page header. It copies a one-line prompt that points the agent
at [`AGENTS.md`](AGENTS.md) on whatever host is serving the site; that file
walks the agent through reading the data, running the site locally and
registering the read-only MCP server in `src/form_mcp.py`.

## What's here

Five pages:

- `federal-analysis.html` - Federal Overview landing (Workforce, Appointees, Contracting)
- `workforce-changes.html` - federal workforce, separations, demographics and occupations, from the Office of Personnel Management (OPM)
- `state-plum.html` - political appointments, from the Office of Personnel Management and the Plum Book (positions only, no incumbent names)
- `spending.html` - federal contract spending and contractor rollups, from USASpending.gov
- `sources.html` - Our Methods: every data source, cited

Plus `index.html` (redirects to the landing page) and `404.html`.

## Architecture

Static HTML + vanilla JavaScript (no framework, no build step) reading JSON from
`data/`. There is no server-side code, no authentication, and no API in this
edition; pages fetch flat files. `make` serves the repository in place, so the
served tree is exactly the source tree.

- `*.html` - the seven pages, hand-authored
- `js/` - per-page vanilla-JS apps; `js/vendor/` holds Chart.js
- `css/` - stylesheets
- `data/` - all JSON the pages fetch, including `contractors/` and `contractors_preview/`
- `scripts/`, `src/` - the scripts that built `data/`; "Regenerating the data" says which run end to end here
- `doc/` - data dictionary and design system
- `SHA256SUMS` - a checksum for every file, written by the build

## Regenerating the data

Every data file traces to a named public source, recorded in its own
`source` field. After a one-time `make setup`, two `make` targets
download a public source and rebuild their files from scratch with what
this edition ships:

```
make setup # one-time: uv sync (sets up the Python 3.14 environment)
make refresh-management # Office of Personnel Management Plum Book -> political-appointment positions (no names)
make refresh-spending # USASpending.gov -> contractor tables for the 24 agencies (slow)
```

Raw downloads go to `../proprietary-data/`, a directory beside your
clone. The other files are not rebuilt by `make`. The table says, for
each file under `data/`, how it was built. A path in a file's `source`
field that is not in your clone names an input not included in this
edition.

| Data file | How it is built |
|---|---|
| `plum_book_current.json`, `plum_book_comparison.json`, `plum_positions_by_org.json` | `make refresh-management` |
| `contractors/*_contractors_fy2024_dedup2.json`, `contractors/*_contractors_fy2025_dedup2.json`, `contractors/*_oct_jun_dedup2.json`, `contractors_preview/*.json` | `make refresh-spending` |
| `age_tenure_crosstab.json` | `scripts/build_age_tenure_crosstab.py`, run by hand |
| `agency_occupation_changes.json` | `scripts/build_agency_occupation_changes.py`, run by hand |
| `bargaining_unit_status.json` | `scripts/extract_bargaining_unit.py`, run by hand |
| `contractor_parent_dag.json` | `src/build_contractor_parent_dag.py`, run by hand |
| `contractor_recipients.json` | `scripts/build_contractor_recipients.py`, run by hand |
| `contractor_scatter.json` | `scripts/build_contractor_scatter.py`, run by hand |
| `contractors_faceted.json` | `scripts/fetch_contractors_faceted.py`, run by hand |
| `employment_baseline.json` | `scripts/build_employment_baseline.py`, run by hand |
| `fedscope_demographics.json` | `scripts/extract_fedscope_demographics.py`, run by hand |
| `fedscope_occupation_changes.json` | `scripts/build_fedscope_occupation_changes.py`, run by hand |
| `fedscope_occupations.json` | `scripts/extract_fedscope_occupations.py`, run by hand |
| `plum_book_2025.json` | `scripts/build_plum_2025_snapshot.py`, run by hand |
| `separations_demographics.json` | `scripts/build_separations_demographics.py`, run by hand |
| `separations_opm_by_agency.json` | `scripts/build_opm_separations_display.py`, run by hand |
| `usaspending_by_account.json` | `scripts/fetch_usaspending_by_account.py`, run by hand |
| `usaspending_contracts_fy2024.json`, `usaspending_changes.json` | `scripts/fetch_usaspending_fy2024.py`, run by hand |
| `federal_workforce.json`, `fedscope_changes.json`, `separations_by_agency.json` | The builder is included (`scripts/build_federal_workforce.py`, `scripts/build_fedscope_changes_from_snapshots.py`, `scripts/build_separations_by_agency.py`), but it reads Office of Personnel Management files prepared by a step not included in this edition |
| `accessions_by_agency.json`, `award_outlays_fy2025.json`, `cbj_appropriations.json`, `contractors/rollup_index.json`, `contractors/state_contractors_fy2025_full_dedup2.json`, `fedscope_trends.json`, `headcount_monthly.json`, `usaspending_contracts.json`, `usaspending_subagency.json`, `usaspending_summary.json` | Built from source files not included in this edition |
| `agencies.json`, `cfo_act_agencies.json`, `external_sources.json`, `glossary.json` | Reference and configuration files with no build script |
| `version.json` | Written when this edition is built |

"Run by hand" means the script is included but `make` does not run it;
most of these read raw files you download first, and each script's
opening comment says which.

Provenance for every file lives in:

- `data/external_sources.json` - the source registry (agency, URL, period, cadence)

- `doc/DATA_DICTIONARY.md` - one entry per shipped data file: its
  source, size and the page that reads it

The underlying data is U.S. federal government information (public
domain). This edition ships the derived JSON so the site runs
immediately.

### Inputs this copy does not include

A few shipped scripts rebuild a shipped file from an intermediate that
this copy leaves out. The shipped output is complete; only a rebuild
needs the input, which you would first regenerate from the raw source.

- `data/contractor_parent_names.json`: read by
  `scripts/dedup_contractors.py` and `src/build_contractor_parent_dag.py`

- `data/contractor_uei_backfill.json`: read by
  `scripts/backfill_contractor_ueis.py` and
  `scripts/finish_der7_landing.py`

- `data/opm_agency_name_crosswalk.json` and
  `data/fedscope_employment_202501_by_agency.json`: read by
  `scripts/build_opm_separations_display.py`

- `data/usaspending_subagency_fy2024.json`: read by
  `scripts/fetch_usaspending_fy2024.py`

Elsewhere, a reference to a file this copy does not ship reads
"[internal note, not in this copy]" (or script, data file, page).

## Privacy

This edition contains no personal data.

## License

This repository is licensed under the Creative Commons
Attribution-NonCommercial 4.0 International License (CC BY-NC 4.0);
see `LICENSE`. Use of this repository constitutes acceptance of the
FORM website's terms of use, https://form-research.org/tos, including
its attribution requirement: any work that uses this repository must
credit FORM, link to https://form-research.org (or the page used), and
name the license. For example:

> Source: Federal Organization and Resource Monitor (FORM), Princeton
> University, form-research.org, accessed [date]. CC BY-NC 4.0.

The federal source data FORM presents is U.S. government work; follow
each original provider's attribution requirements as well.
