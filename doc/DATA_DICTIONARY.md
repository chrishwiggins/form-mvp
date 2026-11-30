# Data Dictionary

Every data file this edition ships, and only those. Each one is read by
one of the five pages (Workforce, Workforce Changes, Appointees,
Contracting, Our Methods) or is needed to rebuild a file that is. How to
rebuild each file is in the table in README.md. This file is generated
from the edition's file list, so it changes when the list does.

## data/accessions_by_agency.json

- Size: 173 KB
- Source: OPM FedScope Accessions record-level cube (202404 to 202503),
  one row per accession, aggregated over all 12 months, by the ACC
  (accession type) field. File: 'March_2025_Accessions.txt'. Regenerate:
  uv run python3 [internal script, not in this copy]
- Read by: js/demographics-charts.js

## data/age_tenure_crosstab.json

- Size: 40 KB
- Source: OPM Federal Workforce Data Employment record cube (2026-08),
  one row per employee; age from age_bracket, years of service banded
  from numeric length_of_service_years. The 24 CFO Act agencies, exactly
  reconciled per agency against data/fedscope_demographics.json.
  Regenerate: uv run python3 scripts/build_age_tenure_crosstab.py
- Read by: js/demographics-charts.js
- Named in scripts: scripts/build_age_tenure_crosstab.py

## data/agencies.json

- Size: 21 KB
- Description: Multi-agency configuration for FORM hierarchy viewer (15
  agencies)
- Read by: federal-analysis.html,
  js/components/working-provenance-system.js, js/contract-display.js,
  js/demographics-charts.js, js/occupations-display.js,
  js/plum-charts.js, js/shared/cfo-act.js, js/shared/utils/constants.js,
  js/shared/workforce-grouping.js, js/state-plum.js, spending.html
- Named in scripts: scripts/build_age_tenure_crosstab.py,
  scripts/build_agency_occupation_changes.py,
  scripts/build_federal_workforce.py, scripts/cfo_act.py,
  scripts/extract_fedscope_changes.py,
  scripts/extract_fedscope_demographics.py,
  scripts/extract_fedscope_occupations.py,
  scripts/fetch_contractors_faceted.py, scripts/fetch_plum_book.py,
  scripts/fetch_usaspending_fy2024.py, scripts/usaspending_common.py,
  src/form_mcp.py

## data/agency_occupation_changes.json

- Size: 115 KB
- Source: FORM-computed from OPM FedScope Employment cubes (2025-01
  fwd_record baseline, 2026-08 FWD current). Per-agency top-15
  occupational series with change vs baseline. Current per-agency counts
  use the same extractor as data/fedscope_occupations.json. Regenerate:
  uv run python3 scripts/build_agency_occupation_changes.py --current
  <may2026 cube> --baseline-cube '202501 Employment'
- Read by: js/occupations-display.js
- Named in scripts: scripts/build_agency_occupation_changes.py

## data/award_outlays_fy2025.json

- Size: 1 MB
- Source: USASpending.gov spending_by_award, contract award types
  A/B/C/D, awards with FY2025 activity, sorted by lifetime Award Amount
  (obligations to date). Total Outlays is lifetime outlays to date,
  linkable only from FY2020 onward; IDV parent vehicles report outlays
  on child awards; null means not linkable, never zero. Regenerate: uv
  run python3 [internal script, not in this copy]
- Read by: js/contract-display.js

## data/bargaining_unit_status.json

- Size: 32 KB
- Source: OPM FedScope Employment Cube 202608 (August 2026, record
  level), field bargaining_unit_status. ELIGIBLE_IN_BU means the
  employee's position is in a certified bargaining unit; OPM does not
  record union membership. Shares are over employees whose status OPM
  published; OPM redacts the status for some agencies, and a department
  with more than 50% redacted has no share. Regenerate: uv run python3
  scripts/extract_bargaining_unit.py --cube "202608 Employment"
- Read by: js/demographics-charts.js, workforce-changes.html
- Named in scripts: scripts/extract_bargaining_unit.py

## data/cbj_appropriations.json

- Size: 8 KB
- Source: FY 2026 Congressional Budget Justification, Department of
  State, Foreign Operations, and Related Programs
- Read by: js/account-contracts.js, js/shared/utils/constants.js

## data/cfo_act_agencies.json

- Size: 13 KB
- Description: The 24 CFO Act agencies, the one canonical agency set for
  every MVP page (PI decision 2026-09-30; plan in
  [internal note, not in this copy]). Hand-kept. Browser copy is generated: uv run
  python3 [internal script, not in this copy] (writes js/shared/cfo-act.js).
  Drift test: tests/unit/data/cfo-act-agencies.test.js.
- Read by: js/components/working-provenance-system.js,
  js/contract-display.js, js/demographics-charts.js,
  js/occupations-display.js, js/plum-charts.js, js/shared/cfo-act.js,
  js/shared/workforce-grouping.js, js/state-plum.js
- Named in scripts: scripts/build_age_tenure_crosstab.py,
  scripts/build_agency_occupation_changes.py,
  scripts/build_federal_workforce.py, scripts/cfo_act.py,
  scripts/extract_fedscope_changes.py,
  scripts/extract_fedscope_demographics.py,
  scripts/extract_fedscope_occupations.py,
  scripts/fetch_contractors_faceted.py, scripts/fetch_plum_book.py,
  scripts/fetch_usaspending_fy2024.py, scripts/usaspending_common.py

## data/contractor_parent_dag.json

- Size: 9 MB
- Source: USASpending Custom Award Data bulk download,
  recipient_parent_uei (SAM.gov UltimateParentUEI), FY2024+FY2025 prime
  contracts (award types A-D), for the agencies in agencies_included
  (the original 15, then the other CFO Act agencies added one at a time
  in B6 with --merge-into-existing). Government-supplied child->parent
  edge, not inferred. Scope is FORM's tracked agencies, not the full
  federal recipient registry.
- Read by: js/contract-display.js
- Named in scripts: scripts/dedup_contractors.py,
  src/build_contractor_parent_dag.py, src/resolve_parent_ids.py

## data/contractor_recipients.json

- Size: 509 KB
- Source: Derived directly from data/contractors_faceted.json.
  USASpending spending_by_category returns both uei and recipient_id
  natively on every row, so no separate name or UEI resolution step is
  needed. recipient_id is the key the recipient profile URL requires
  (GET /api/v2/recipient/<uei>/ returns 400). Regenerate: uv run python3
  scripts/build_contractor_recipients.py
- Read by: js/contract-display.js
- Named in scripts: scripts/build_contractor_recipients.py,
  src/resolve_parent_ids.py

## data/contractor_scatter.json

- Size: 1 MB
- Source: Paired from the per-agency USASpending contractor files
  ([private data repo]/contractors), FY2024 and FY2025, joined by UEI
  when both rows carry one, else by exact name (same semantics as the
  table's year merge). Top 1500 pairs per agency by larger-year
  spending. Regenerate: uv run python3
  scripts/build_contractor_scatter.py
- Read by: js/contract-display.js
- Named in scripts: scripts/build_contractor_scatter.py

## Contractor tables by agency (data/contractors/*_dedup2.json)

- Files: 98, 42 MB in all
- Read by: js/contract-display.js
- Named in scripts: scripts/backfill_contractor_ueis.py,
  scripts/dedup_contractors.py, src/form_mcp.py,
  src/resolve_parent_ids.py

## data/contractors_faceted.json

- Size: 4 MB
- Source: USASpending.gov spending_by_category (recipient_duns), FY2025,
  contract award types A/B/C/D. Top contractors faceted by awarding
  subtier agency, by PSC spending category, and by NAICS industry
  (SME.1; PSC and NAICS are independent codings). Regenerate: uv run
  python3 scripts/fetch_contractors_faceted.py (add --dim naics to
  refresh only the NAICS facet)
- Read by: js/contract-display.js
- Named in scripts: scripts/build_contractor_recipients.py,
  scripts/fetch_contractors_faceted.py

## Contractor previews by agency (data/contractors_preview/*.json)

- Files: 15, 31 KB in all
- Read by: js/contract-display.js
- Named in scripts: scripts/generate_contractor_previews.py

## data/employment_baseline.json

- Size: 526 B
- Source: OPM FedScope record-level Employment cubes, governmentwide
  totals (all agencies): OPM Federal Workforce Data (Employment,
  2025-01); OPM Federal Workforce Data (Employment, 2026-08).
- Read by: js/workforce-changes.js, workforce-changes.html
- Named in scripts: scripts/build_employment_baseline.py

## data/external_sources.json

- Size: 4 KB
- Description: Registry of external transparency data sources evaluated
  for FORM integration. Each source carries explicit provenance
  metadata: tier (A/B/C/D authority), temporal health, methodology, and
  rationale for inclusion or exclusion.
- Read by: js/components/provenance-badge.js, js/external-sources-app.js

## data/federal_workforce.json

- Size: 16 KB
- Read by: js/components/working-provenance-system.js,
  js/federal-app.js, js/shared/workforce-grouping.js
- Named in scripts: scripts/build_federal_workforce.py

## data/fedscope_changes.json

- Size: 188 KB
- Description: Workforce changes between 2025-01 and 2026-08: GS grade
  shifts, age-bracket shifts, and subagency headcount changes.
- Source: FORM-computed from OPM FedScope record-level cubes (2025-01 →
  2026-08)
- Read by: js/demographics-charts.js, js/workforce-changes.js
- Named in scripts: scripts/build_fedscope_changes_from_snapshots.py,
  scripts/extract_fedscope_changes.py,
  scripts/extract_fedscope_demographics.py

## data/fedscope_demographics.json

- Size: 2 MB
- Description: GS grade, tenure, and age distributions by agency and
  subagency
- Source: OPM Federal Workforce Data (Employment, 2026-08)
- Read by: js/demographics-charts.js, js/shared/utils/constants.js
- Named in scripts: scripts/build_age_tenure_crosstab.py,
  scripts/build_fedscope_changes_from_snapshots.py,
  scripts/build_separations_demographics.py,
  scripts/extract_fedscope_demographics.py

## data/fedscope_occupation_changes.json

- Size: 5 KB
- Description: Top 15 occupational series by magnitude of headcount
  change, federal-wide (all agencies), 2025-01 to 2026-08.
- Source: FORM-computed from OPM FedScope record-level cubes (2025-01 to
  2026-08)
- Read by: js/demographics-charts.js
- Named in scripts: scripts/build_fedscope_occupation_changes.py

## data/fedscope_occupations.json

- Size: 104 KB
- Description: Top occupational series by agency (the 24 CFO Act
  agencies) plus a full-federal-government roll-up (all agencies)
- Source: OPM FedScope Federal Workforce Data (FWD) Employment cube
- Read by: js/occupations-display.js
- Named in scripts: scripts/build_agency_occupation_changes.py,
  scripts/extract_fedscope_occupation_snapshot.py,
  scripts/extract_fedscope_occupations.py

## data/fedscope_trends.json

- Size: 2 KB
- Description: Quarterly employment trends by agency (FY2023-FY2026)
- Source: OPM FedScope Historical Employment Data
- Read by: js/federal-app.js

## data/glossary.json

- Size: 9 KB
- Read by: js/components/glossary.js

## data/headcount_monthly.json

- Size: 813 KB
- Source: OPM employment snapshots, data.opm.gov/api/v1/files/employment
  (Parquet), downloaded by [internal script, not in this copy];
  manifest.json alongside the raw files
- Read by: js/demographics-charts.js, js/headcount-over-time.js,
  workforce-changes.html
- Named in scripts: src/form_mcp.py

## data/plum_book_2025.json

- Size: 242 KB
- Description: Political and career senior positions by agency, mid-2025
  snapshot
- Source: OPM Plum Book (ESCS API), as archived by the Internet Archive
  Wayback Machine
- Read by: js/state-plum.js
- Named in scripts: scripts/build_plum_2025_snapshot.py

## data/plum_book_comparison.json

- Size: 250 KB
- Source: OPM Plum Book comparison: Biden archive vs current
- Read by: js/plum-charts.js, js/state-plum.js
- Named in scripts: scripts/fetch_plum_book.py

## data/plum_book_current.json

- Size: 251 KB
- Description: Political appointment and career senior positions by
  agency (unique positions; see counting_rule)
- Source: OPM Plum Book (ESCS API)
- Read by: js/components/working-provenance-system.js,
  js/plum-charts.js, js/shared/provenance-helpers.js, js/state-plum.js
- Named in scripts: scripts/build_plum_2025_snapshot.py,
  scripts/build_plum_positions_by_org.py, scripts/fetch_plum_book.py,
  src/form_mcp.py

## data/plum_positions_by_org.json

- Size: 1 MB
- Source: OPM Plum Book (ESCS API), position-level detail from the
  cached export data/source/plum_book_current.csv (same pull as
  plum_book_current.json). Position TITLES + appointment type +
  filled/vacant status only; incumbent person names are excluded (PII).
  Regenerate: uv run python3 scripts/build_plum_positions_by_org.py
- Read by: js/state-plum.js, state-plum.html
- Named in scripts: scripts/build_plum_positions_by_org.py

## data/separations_by_agency.json

- Size: 189 KB
- Source: OPM FedScope Separations record-level cube (202404 to 202503),
  one row per separation, aggregated over all 12 months. File:
  'March_2025_Separations.txt'. Regenerate: uv run python3
  scripts/build_separations_by_agency.py
- Read by: js/demographics-charts.js
- Named in scripts: scripts/build_opm_separations_display.py,
  scripts/build_separations_by_agency.py,
  scripts/build_separations_demographics.py

## data/separations_demographics.json

- Size: 514 KB
- Source: OPM FedScope Separations record-level cube (202404 to 202503),
  one row per separation; age from AGELVLT, grade from GRD+PAYPLAN (GS
  grades only; all other pay plans grouped as Non-GS). File:
  'March_2025_Separations.txt'. Regenerate: uv run python3
  scripts/build_separations_demographics.py
- Read by: js/demographics-charts.js
- Named in scripts: scripts/build_separations_demographics.py

## data/separations_opm_by_agency.json

- Size: 9 KB
- Source: OPM Workforce Changes analytics export
  (data.opm.gov/explore-data/analytics/workforce-changes), EHRI Dynamics
  dataset. Per-agency separations/accessions/net-change for the window
  since 2025-01-20 through August 2026. OPM release 1.16.1 (site updated
  2026-10-07). Raw CSV in the project's raw-data store, under
  Fedscope/2025 Separations/opm-analytics-export_202501-20-to-202608/.
  Department names crosswalked via data/opm_agency_name_crosswalk.json
  (DEPARTMENT OF WAR = DoD). Regenerate: uv run python3
  scripts/build_opm_separations_display.py
- Read by: js/workforce-changes.js
- Named in scripts: scripts/build_opm_separations_display.py

## data/usaspending_by_account.json

- Size: 42 KB
- Source: USASpending.gov API v2
- Read by: js/account-contracts.js
- Named in scripts: scripts/fetch_usaspending_by_account.py

## data/usaspending_changes.json

- Size: 189 KB
- Description: Year-over-year contract spending changes (FY2024 vs
  FY2025)
- Source: USASpending.gov API
- Read by: js/agency-comparison.js, js/contract-display.js
- Named in scripts: scripts/fetch_usaspending_fy2024.py

## data/usaspending_contracts.json

- Size: 186 KB
- Source: USASpending.gov API - spending_by_category + recipient_duns
- Read by: js/agency-comparison.js, js/contract-display.js,
  js/contractor-api-client.js, js/packed-bubbles.js
- Named in scripts: scripts/fetch_contractors_faceted.py,
  scripts/fetch_usaspending_fy2024.py

## data/usaspending_contracts_fy2024.json

- Size: 118 KB
- Source: USASpending.gov API (FY2024)
- Read by: js/contract-display.js, js/contractor-api-client.js
- Named in scripts: scripts/fetch_usaspending_fy2024.py

## data/usaspending_subagency.json

- Size: 23 KB
- Source: USASpending.gov API - spending_by_category/awarding_subagency
- Read by: js/contract-display.js
- Named in scripts: scripts/fetch_contractors_faceted.py,
  scripts/fetch_usaspending_fy2024.py

## data/usaspending_summary.json

- Size: 18 KB
- Source: USASpending.gov API
- Read by: federal-analysis.html, js/spending-display.js, spending.html

## data/version.json

- Size: 80 B
- Read by: js/external-sources-app.js
