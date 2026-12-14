# FORM (Federal Organization and Resource Monitor) - source-available local build.
#
# The site is static HTML/JS/CSS + JSON data. It needs NO login, NO cloud,
# NO database, NO secrets. `make` serves it in place with Python's stdlib.
#
#   make                     # serve the site at http://localhost:8000
#   make serve               # same
#   make setup               # install Python deps for the refresh targets (uv)
#   make refresh-management  # rebuild the Plum Book files from the Office of Personnel Management
#   make refresh-spending    # rebuild the contractor tables from USASpending.gov
#
# Each refresh target downloads its public source and needs nothing else.
# Other data files are not rebuilt by make; README.md lists which shipped
# script builds each one and which were built from source files not included
# in this edition.
#
# Only `python3` is required to RUN the site. The refresh targets additionally
# need `uv` (https://docs.astral.sh/uv/) and Python 3.14 (see .python-version).
# Raw downloads go to ../proprietary-data/, a directory beside this clone.

.DEFAULT_GOAL := serve
PORT ?= 8000

.PHONY: serve setup refresh-management refresh-spending

serve:
	@echo "FORM is serving at http://localhost:$(PORT)/"
	@echo "(static site; press Ctrl+C to stop)"
	@python3 -m http.server $(PORT)

setup:
	@command -v uv >/dev/null 2>&1 || { echo "install uv first: https://docs.astral.sh/uv/"; exit 1; }
	uv sync

# Office of Personnel Management Plum Book (positions only, no incumbent names)
#   -> data/plum_book_current.json, data/plum_book_comparison.json,
#      data/plum_positions_by_org.json
# The CSVs are cached in data/source/; delete them to download fresh copies.
refresh-management:
	uv run python3 scripts/fetch_plum_book.py
	uv run python3 scripts/build_plum_positions_by_org.py

# USASpending.gov prime contracts for the 24 agencies, whole fiscal years 2024
# and 2025 and October to June of fiscal years 2025 and 2026
#   -> data/contractors/*_dedup2.json (what spending.html reads),
#      data/contractors_preview/*.json
# Full downloads go to ../proprietary-data/contractors/. Companies are rolled
# up to their parent with the shipped data/contractor_parent_dag.json, which
# this target does not rebuild.
refresh-spending:
	uv run python3 scripts/fetch_contractors_unlimited.py --fiscal-year 2024 --parallel
	uv run python3 scripts/fetch_contractors_unlimited.py --fiscal-year 2025 --parallel
	uv run python3 scripts/fetch_contractors_unlimited.py --fiscal-year 2025 --window oct-jun
	uv run python3 scripts/fetch_contractors_unlimited.py --fiscal-year 2026 --window oct-jun
	uv run python3 scripts/finish_der7_landing.py
	uv run python3 scripts/generate_contractor_previews.py
