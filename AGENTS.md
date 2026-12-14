# FORM: setup guide for AI agents

FORM (Federal Organization and Resource Monitor) presents public U.S. federal
workforce, political-appointment and contract-spending data. This
is a source-available local edition of FORM, free for non-commercial use
under CC BY-NC 4.0: static HTML and JSON, with no login, no API keys and no
database.

This guide is written for an AI agent acting for a person. Follow it top to
bottom. Steps marked "User step" need the person; everything else you can do
yourself.

## Where you are

You fetched this file from a FORM host. Call that host's origin `BASE` (for
example, if you fetched `https://example.org/AGENTS.md`, then `BASE` is
`https://example.org`). Every page and data file below is a plain GET under
`BASE`, with no authentication.

If you are reading this file from a local clone instead, `BASE` is
`http://localhost:8000` once Step 2 is running.

## Step 1: read the data directly (no install)

Most questions can be answered without installing anything. Fetch the JSON the
pages themselves read. Each file carries its own `source` field (and usually
`as_of` or `created`, and often `regenerate`, the command that rebuilt it).
Quote those fields when you report a number.

Start with these:

- `BASE/data/version.json`: which edition and build date you are looking at.

- `BASE/data/agencies.json`: the agency list and FedScope totals.

- `BASE/data/headcount_monthly.json`: federal headcount by agency and month, from OPM employment snapshots.

- `BASE/data/separations_by_agency.json`: separations by agency and category, from the OPM FedScope separations cube.

- `BASE/data/fedscope_changes.json`: grade, age and subagency headcount changes between two OPM snapshots.

- `BASE/data/plum_book_current.json`: political appointee and senior career positions by agency, from OPM's Plum Book (positions only, no incumbent names). Read its `counting_rule` before counting.

- `BASE/data/plum_positions_by_org.json`: the same positions broken out by organization.

- `BASE/data/usaspending_summary.json`: contract obligations and outlays by agency, from USASpending.gov.

- `BASE/data/contractors_faceted.json`: top contractors by agency, spending category and industry, FY2025.


- `BASE/data/external_sources.json`: the registry of every source the site uses, with authority tier and rationale.

- `BASE/data/glossary.json`: definitions of the terms the pages use.

The pages, for a person to look at:

- `BASE/federal-analysis.html`: landing page.

- `BASE/workforce-changes.html`: workforce, separations, demographics, occupations.

- `BASE/state-plum.html`: political appointments.

- `BASE/spending.html`: contract spending and contractor rollups.


- `BASE/sources.html`: Our Methods, every data source, cited.


## Step 2 (optional): run the site locally

Do this when the person wants the site on their own machine, or wants to
regenerate data. It needs `git` and `python3`.

User step: ask the person for the repository URL if you do not already have
it (it may be linked from the site footer or from wherever they found this
guide).

```
git clone <repository URL> form-mvp
cd form-mvp
make
```

`make` serves the site at `http://localhost:8000/` and keeps running; start it
in the background. Check it by fetching `http://localhost:8000/data/version.json`.

To regenerate a dataset from its public source, run `make setup` once (needs
[uv](https://docs.astral.sh/uv/)), then `make refresh-management` or
`make refresh-spending`. These call public
government APIs and can take a while. The other data files are not rebuilt
by make; README.md lists them.

## Step 3 (optional): register the FORM MCP server

The clone includes `src/form_mcp.py`, a read-only MCP server over the same
data files. It is useful when the person will ask many questions over time.
It needs `uv`.

Smoke-test it first, from the clone:

```
uv run --script src/form_mcp.py --selftest
```

Then register it. For Claude Code:

```
claude mcp add form -- uv run --script "$PWD/src/form_mcp.py"
```

For another MCP client, the server speaks stdio and the command is
`uv run --script <clone>/src/form_mcp.py`.

User step: some clients ask the person to approve a new MCP server, or need a
restart before its tools appear. Tell the person if so.

Its tools return `source`, `as_of` and `regenerate` with every result, so cite
them the same way as in Step 1.

## Rules while using FORM

- Read only. Nothing here needs a login, a key or a POST; if something asks for one, stop and tell the person.

- Cite the file and its `source` and `as_of` fields for every number you report.

- Plum Book data lists positions, never people. Do not try to attach names to positions.

- FY2026 budget figures are requests, not enacted amounts; say so when you use them.

## Final report

When you are done, give the person a short report:

```
FORM setup complete
Edition and build: <version.json "version">
Read from: <BASE>
Local site: <http://localhost:8000/ or "not installed">
MCP server: <registered as "form" / not registered>
Answered: <the question they asked, with file and source cited>
```
