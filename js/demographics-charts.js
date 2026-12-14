/**
 * Demographics Charts - Aggregate GS Grade, Tenure, Age, and YoY Changes
 * for the Federal Overview page. Uses Chart.js (loaded by federal-analysis.html).
 *
 * Data sources:
 *   data/fedscope_demographics.json      (OPM FedScope October 2026 snapshot)
 *   data/fedscope_changes.json           (Jan 2025 vs October 2026 agency+subagency deltas)
 *   data/fedscope_occupation_changes.json (top-15 occupation changes, ticket 2.3.2.2)
 *   data/separations_by_agency.json      (OPM Separations by agency/subagency, ticket 2.4.2)
 *   data/accessions_by_agency.json       (OPM Accessions by agency/subagency, ticket 2.4.3)
 */

(function () {
    'use strict';

    // The 24 CFO Act agencies (batch B2b of [internal note, not in this copy]), in
    // statutory order, with their colors and short names, all from
    // window.CFO_ACT (js/shared/cfo-act.js, generated from
    // data/cfo_act_agencies.json). The FedScope files are keyed by each
    // agency's primary FedScope code (Defense = DD, with Army, Navy and Air
    // Force folded in). Ticket 2.3.3 sums across every one of these present in
    // the data when no single agency is selected, and the "All N agencies"
    // label counts them from the data. Until 2026-10-04 this was a private
    // list of 15.
    var CFO = (typeof window !== 'undefined' && window.CFO_ACT && window.CFO_ACT.agencies)
        ? window.CFO_ACT : null;
    var AGENCY_ORDER = [];
    var AGENCY_COLORS = {};
    var AGENCY_SHORT = {};
    if (CFO) {
        CFO.agencies.forEach(function (a) {
            AGENCY_ORDER.push(a.fedscope);
            AGENCY_COLORS[a.fedscope] = a.color;
            AGENCY_SHORT[a.fedscope] = a.short;
        });
    }

    var snapshotData = null;
    var changesData = null;
    var occChangesData = null;
    var separationsData = null;
    var accessionsData = null;
    var exitDemoData = null;   // DER.5: age/grade of separators
    var ageTenureData = null;  // DER.6: age x years-of-service cross-tab
    var gsChart = null;
    var tenureChart = null;
    var ageChart = null;
    var occChangesChart = null;
    var exitDemoChart = null;
    var ageTenureChart = null;

    // Tickets 2.4.2/2.4.3: the separations and accessions charts each have their
    // OWN drill state and Chart instance, independent of the demographics agency
    // dropdown, because their universe is all ~122 federal agencies (not the 15
    // tracked on the rest of the site). Chart instances keyed by chartKey.
    var flowCharts = { separations: null, accessions: null };

    // Ticket 2.3.3: null = all tracked agencies summed; otherwise a single
    // agency code (e.g. 'VA') to scope every chart to that one agency.
    var currentAgency = null;
    var currentView = 'snapshot';

    // Codes actually present in the loaded data, in AGENCY_ORDER order.
    // Without js/shared/cfo-act.js on the page, whatever the JSON has.
    function availableCodes(data) {
        if (!data || !data.agencies) return [];
        if (!AGENCY_ORDER.length) return Object.keys(data.agencies);
        return AGENCY_ORDER.filter(function (c) { return data.agencies[c]; });
    }

    // The set of agency codes a chart should aggregate over, honoring the
    // dropdown selection. Returns [currentAgency] when one is chosen, else
    // every available code.
    function activeCodes(data) {
        if (currentAgency && data && data.agencies && data.agencies[currentAgency]) {
            return [currentAgency];
        }
        return availableCodes(data);
    }

    // Human-readable scope suffix for headings/source lines.
    function scopeLabel(data) {
        if (currentAgency && data && data.agencies && data.agencies[currentAgency]) {
            return data.agencies[currentAgency].name;
        }
        var n = availableCodes(data).length;
        return 'All ' + n + (CFO ? ' CFO Act Agencies' : ' Agencies');
    }

    // Sum of total_employees over the codes in scope (snapshot file).
    function scopeEmployees(data) {
        if (!data || !data.agencies) return null;
        var codes = activeCodes(data);
        var sum = 0;
        for (var i = 0; i < codes.length; i++) {
            var n = data.agencies[codes[i]].total_employees;
            if (typeof n !== 'number') return null;
            sum += n;
        }
        return sum;
    }

    async function init() {
        try {
            var results = await Promise.all([
                fetch('data/fedscope_demographics.json'),
                fetch('data/fedscope_changes.json'),
                fetch('data/fedscope_occupation_changes.json'),
                fetch('data/separations_by_agency.json'),
                fetch('data/accessions_by_agency.json'),
                fetch('data/separations_demographics.json'),
                fetch('data/age_tenure_crosstab.json'),
            ]);
            if (results[0].ok) snapshotData = await results[0].json();
            if (results[1].ok) changesData = await results[1].json();
            if (results[2].ok) occChangesData = await results[2].json();
            if (results[3].ok) separationsData = await results[3].json();
            if (results[4].ok) accessionsData = await results[4].json();
            if (results[5].ok) exitDemoData = await results[5].json();
            if (results[6].ok) ageTenureData = await results[6].json();
        } catch (e) {
            console.warn('Demographics charts: could not load data', e);
        }

        populateAgencyDropdown();

        if (snapshotData) {
            renderGSChart(snapshotData);
            renderTenureChart(snapshotData);
            renderAgeChart(snapshotData);
        }
        if (ageTenureData) renderAgeTenureChart(ageTenureData);
        wireExitDemoControls();

        // Wire up toggle buttons. The selected state is the .active class (see
        // css/styles.css), not inline styles: that way it can be applied on
        // first paint rather than only after a click. currentView is already
        // 'snapshot' here, so mark the matching button before anyone touches it.
        var toggleBtns = document.querySelectorAll('.demographics-toggle');
        function setActiveToggle(view) {
            toggleBtns.forEach(function (b) {
                var on = b.getAttribute('data-view') === view;
                b.classList.toggle('active', on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
        }
        toggleBtns.forEach(function (btn) {
            btn.addEventListener('click', function () {
                var view = btn.getAttribute('data-view');
                setActiveToggle(view);
                switchView(view);
            });
        });
        setActiveToggle(currentView);
    }

    // Ticket 2.3.3: build the agency filter dropdown. "All 24 CFO Act
    // agencies" is the default (value ''); each option is an agency in
    // AGENCY_ORDER (statutory) order with
    // its total headcount for orientation. Changing it re-renders whichever
    // view is active.
    function populateAgencyDropdown() {
        var sel = document.getElementById('demographics-agency-select');
        if (!sel) return;
        // Prefer the snapshot data for the option list; fall back to changes.
        var src = snapshotData || changesData;
        var codes = availableCodes(src);

        var opts = ['<option value="">All ' + codes.length
            + (CFO ? ' CFO Act agencies' : ' agencies') + '</option>'];
        codes.forEach(function (c) {
            var ag = src.agencies[c];
            var head = (ag && typeof ag.total_employees === 'number')
                ? ' (' + ag.total_employees.toLocaleString() + ')'
                : '';
            opts.push('<option value="' + c + '">' + ag.name + head + '</option>');
        });
        sel.innerHTML = opts.join('');

        var noteEl = document.getElementById('demographics-coverage');
        if (noteEl && CFO && CFO.coverageNote && src) {
            CFO.coverageNote(noteEl, Object.keys(src.agencies), { source: 'the OPM FedScope cube' });
        }
        var sourceText = document.getElementById('demographics-source');
        if (sourceText && snapshotData) setSourceText(sourceText, snapshotSourceText());

        sel.addEventListener('change', function () {
            currentAgency = sel.value || null;
            switchView(currentView);
        });
    }

    function switchView(view) {
        currentView = view;
        var sepContainer = document.getElementById('separations-container');
        var accContainer = document.getElementById('accessions-container');
        var sectionTitle = document.getElementById('demographics-section-title');
        var sourceText = document.getElementById('demographics-source');

        var gsContainer = document.getElementById('gs-aggregate-container');
        var gsNote = document.getElementById('gs-suppressed-note');
        var ageContainer = document.getElementById('age-aggregate-container');

        if (view === 'snapshot') {
            if (snapshotData) {
                renderGSChart(snapshotData);
                renderTenureChart(snapshotData);
                renderAgeChart(snapshotData);
            }
            // Snapshot GS distribution is always shown (PAYPLAN-filtered, validated).
            if (gsContainer) gsContainer.style.display = '';
            if (gsNote) gsNote.style.display = 'none';
            // Age distribution is a snapshot-only view (no age-changes series).
            if (ageContainer) ageContainer.style.display = '';
            // DER.6: experience structure (age x YoS) is snapshot-only.
            var atContainer = document.getElementById('age-tenure-container');
            if (ageTenureData) {
                renderAgeTenureChart(ageTenureData);
                if (atContainer) atContainer.style.display = '';
            } else if (atContainer) {
                atContainer.style.display = 'none';
            }
            var edContainerSnap = document.getElementById('exitdemo-container');
            if (edContainerSnap) edContainerSnap.style.display = 'none';
            if (exitDemoChart) { exitDemoChart.destroy(); exitDemoChart = null; }
            if (sepContainer) sepContainer.style.display = 'none';
            if (flowCharts.separations) { flowCharts.separations.destroy(); flowCharts.separations = null; }
            if (accContainer) accContainer.style.display = 'none';
            if (flowCharts.accessions) { flowCharts.accessions.destroy(); flowCharts.accessions = null; }
            var occContainerSnap = document.getElementById('occ-changes-container');
            if (occContainerSnap) occContainerSnap.style.display = 'none';
            if (occChangesChart) { occChangesChart.destroy(); occChangesChart = null; }
            if (sectionTitle) sectionTitle.textContent = 'Workforce Demographics (OPM FedScope, October 2026)';
            if (sourceText) setSourceText(sourceText, snapshotSourceText());
        } else if (view === 'changes') {
            // Ticket 2.3.2.1: the changes view shows grade changes and age
            // changes for the full workforce, organized by the 24 CFO Act agencies, and
            // NO subagency rows (the old top-12 subagency-movers chart was
            // "random and weird" per PM). GS-grade deltas are no longer
            // suppressed: the Sep-2024 baseline now uses PPGRD's GS- prefix
            // (true GS-only, matching the FWD pay_plan_code=="GS" current
            // endpoint), so both endpoints share one grade definition and the
            // delta is honest (QA 2026-07-18, see doc/fedscope-qa-report).
            var gsSuppressed = changesData && changesData.gs_suppressed;
            if (changesData) {
                if (!gsSuppressed) renderGSChangesChart(changesData);
                renderAgeChangesChart(changesData);
            }
            if (gsSuppressed) {
                if (gsChart) { gsChart.destroy(); gsChart = null; }
                if (gsContainer) gsContainer.style.display = 'none';
                if (gsNote) gsNote.style.display = '';
            } else {
                if (gsContainer) gsContainer.style.display = '';
                if (gsNote) gsNote.style.display = 'none';
            }
            // The snapshot age card (all-agency histogram) is hidden in the
            // changes view; the age-CHANGES chart reuses the tenure canvas.
            if (ageContainer) ageContainer.style.display = 'none';
            if (ageChart) { ageChart.destroy(); ageChart = null; }
            var atContainerChg = document.getElementById('age-tenure-container');
            if (atContainerChg) atContainerChg.style.display = 'none';
            if (ageTenureChart) { ageTenureChart.destroy(); ageTenureChart = null; }

            // Tickets 2.4.2 / 2.4.3: separations and accessions horizontal
            // stacked bars. Federal-wide (all ~122 agencies in OPM's flow cubes)
            // each with its own internal agency drill; they do NOT follow the
            // demographics agency dropdown, since their universe is broader than
            // the 24 CFO Act agencies (open question 6 of the plan).
            if (separationsData) {
                renderSeparationsChart(separationsData);
                if (sepContainer) sepContainer.style.display = '';
            } else {
                if (sepContainer) sepContainer.style.display = 'none';
                if (flowCharts.separations) { flowCharts.separations.destroy(); flowCharts.separations = null; }
            }
            if (accessionsData) {
                renderAccessionsChart(accessionsData);
                if (accContainer) accContainer.style.display = '';
            } else {
                if (accContainer) accContainer.style.display = 'none';
                if (flowCharts.accessions) { flowCharts.accessions.destroy(); flowCharts.accessions = null; }
            }

            // DER.5: age/grade of the people separating (exit demographics).
            var edContainer = document.getElementById('exitdemo-container');
            if (exitDemoData) {
                renderExitDemoChart(exitDemoData);
                if (edContainer) edContainer.style.display = '';
            } else if (edContainer) {
                edContainer.style.display = 'none';
            }

            // Ticket 2.3.2.2: top-15 occupation-changes by magnitude. This data
            // is federal-wide only (all agencies), so it shows when no single
            // agency is selected and is hidden when the dropdown scopes to one
            // agency (we have no per-agency occupation-change series to show).
            // VQA M4: this card used to disappear entirely when an agency was
            // selected. The reason was sound but invisible, so the user saw a
            // card vanish and would reasonably read it as a bug, or as "this
            // agency had no occupation changes". Keep the card and say why.
            var occContainer = document.getElementById('occ-changes-container');
            var occPlot = document.getElementById('occ-changes-plot');
            var occNote = document.getElementById('occ-changes-unavailable');
            var occHeading = document.getElementById('occ-changes-heading');
            if (occContainer) occContainer.style.display = occChangesData ? '' : 'none';
            if (occChangesData && !currentAgency) {
                renderOccChangesChart(occChangesData);
                if (occPlot) occPlot.style.display = '';
                if (occNote) occNote.style.display = 'none';
                if (occHeading) occHeading.textContent =
                    'Largest Occupation Changes (Federal-wide, Jan 2025 to October 2026)';
            } else if (occChangesData) {
                if (occChangesChart) { occChangesChart.destroy(); occChangesChart = null; }
                if (occPlot) occPlot.style.display = 'none';
                if (occNote) {
                    occNote.style.display = '';
                    occNote.textContent = 'Occupation changes are tracked federal-wide only, so this '
                        + 'chart is not available for a single agency. Clear the agency filter to '
                        + 'view it. The separations and accessions charts above have their own '
                        + 'per-agency drill-downs.';
                }
                if (occHeading) occHeading.textContent = 'Largest Occupation Changes';
            }

            if (sectionTitle) sectionTitle.textContent = 'Workforce Changes (Jan 2025 to October 2026)';
            if (sourceText) setSourceText(sourceText, changesSourceText());
        }
    }

    // REL.drA.11: the section source and the one under each chart say the same.
    function setSourceText(el, text) {
        el.textContent = text;
        document.querySelectorAll('.demographics-chart-source').forEach(function (p) {
            p.textContent = text;
        });
    }

    // Source lines that fold in the current agency scope (ticket 2.3.3).
    function snapshotSourceText() {
        var scope = scopeLabel(snapshotData);
        var base = 'Source: OPM FedScope Employment Cube (October 2026).';
        if (currentAgency && snapshotData && snapshotData.agencies[currentAgency]) {
            var n = snapshotData.agencies[currentAgency].total_employees;
            // Open question 5 default (B2a/B2b): USAID stays one of the 24, with a note.
            var usaid = currentAgency === 'AM'
                ? ' USAID was folded into the State Department during 2025, so the October 2026 cube holds only a small remnant of it.'
                : '';
            return base + ' Showing ' + scope + ' ('
                + (typeof n === 'number' ? n.toLocaleString() : '?') + ' employees).' + usaid;
        }
        var total = scopeEmployees(snapshotData);
        return base + ' Covers ' + (total === null ? '' : total.toLocaleString() + ' employees across ')
            + 'the ' + availableCodes(snapshotData).length
            + (CFO ? ' CFO Act agencies' : ' agencies') + '.';
    }

    function changesSourceText() {
        var scope = scopeLabel(changesData);
        return 'Source: FORM-computed from OPM FedScope record-level cubes (Jan 2025 to October 2026). '
            + 'Showing ' + scope + '. GS-grade changes use a consistent GS-only definition across both '
            + 'endpoints. Age changes are exact '
            + 'headcounts per bracket.';
    }

    // --- Snapshot views ---

    function renderGSChart(data) {
        var canvas = document.getElementById('gs-aggregate-chart');
        if (!canvas || typeof Chart === 'undefined') return;

        // Ticket 2.3.1.1 (PM alignment 2026-06-23): show GS-9 and up only
        // (suppress GS-1..GS-8 and Non-GS), and undo the per-agency stacked
        // color-coding. So we (a) filter to GS-9..GS-15 grades and (b) sum
        // across all agencies into ONE aggregate dataset, unstacked.
        var KEEP_GRADES = ['GS-9', 'GS-10', 'GS-11', 'GS-12', 'GS-13', 'GS-14', 'GS-15'];

        var codes = activeCodes(data);
        if (!codes.length) return;

        // Aggregate counts per kept grade across the active agencies.
        var totals = {};
        KEEP_GRADES.forEach(function (g) { totals[g] = 0; });
        for (var a = 0; a < codes.length; a++) {
            var agency = data.agencies[codes[a]];
            if (!agency || !agency.gs_distribution) continue;
            agency.gs_distribution.forEach(function (d) {
                if (Object.prototype.hasOwnProperty.call(totals, d.label)) {
                    totals[d.label] += (d.count || 0);
                }
            });
        }

        var gsLabels = KEEP_GRADES.slice();
        var gsData = KEEP_GRADES.map(function (g) { return totals[g]; });

        if (gsChart) gsChart.destroy();
        gsChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: gsLabels,
                datasets: [{
                    label: 'Employees (GS-9 and up)',
                    data: gsData,
                    backgroundColor: '#2e5a87',
                    borderWidth: 0
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                return ctx.raw.toLocaleString() + ' employees';
                            }
                        }
                    }
                },
                scales: {
                    x: { stacked: false, ticks: { font: { size: 10 } }, title: { display: true, text: 'GS Grade', font: { size: 11 } } },
                    y: {
                        stacked: false,
                        ticks: { font: { size: 10 }, callback: function (v) { return window.formatAxisThousands(v); } },
                        title: { display: true, text: 'Employees', font: { size: 11 } }
                    }
                }
            }
        });

        // Update heading
        var card = canvas.closest('div[style*="background"]');
        if (card) {
            var h4 = card.querySelector('h4');
            if (h4) h4.textContent = 'GS Grade Distribution (GS-9 and up, ' + scopeLabel(data) + ')';
        }
    }

    function renderTenureChart(data) {
        var canvas = document.getElementById('tenure-aggregate-chart');
        if (!canvas || typeof Chart === 'undefined') return;

        var tenureLabels = [];
        var agencyDatasets = [];

        var codes = activeCodes(data);
        if (!codes.length) return;
        var firstAgency = data.agencies[codes[0]];
        if (!firstAgency) return;
        for (var i = 0; i < firstAgency.tenure_distribution.length; i++) {
            var d = firstAgency.tenure_distribution[i];
            if (d.code === 'Z' && d.count === 0) continue;
            tenureLabels.push(d.label);
        }

        for (var a = 0; a < codes.length; a++) {
            var code = codes[a];
            var agency = data.agencies[code];
            if (!agency) continue;
            var counts = agency.tenure_distribution
                .filter(function (d) { return d.code !== 'Z' || d.count > 0; })
                .map(function (d) { return d.count; });
            agencyDatasets.push({
                label: AGENCY_SHORT[code] || agency.name,
                data: counts,
                backgroundColor: AGENCY_COLORS[code] || '#6b7280',
                borderWidth: 0
            });
        }

        if (tenureChart) tenureChart.destroy();
        tenureChart = new Chart(canvas, {
            type: 'bar',
            data: { labels: tenureLabels, datasets: agencyDatasets },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: agencyDatasets.length > 1, position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                return ctx.dataset.label + ': ' + ctx.raw.toLocaleString();
                            }
                        }
                    }
                },
                scales: {
                    x: { stacked: true, ticks: { font: { size: 10 }, maxRotation: 45 }, title: { display: true, text: 'Years of Service', font: { size: 11 } } },
                    y: {
                        stacked: true,
                        ticks: { font: { size: 10 }, callback: function (v) { return window.formatAxisThousands(v); } },
                        title: { display: true, text: 'Employees', font: { size: 11 } }
                    }
                }
            }
        });

        // Update heading
        var card = canvas.closest('div[style*="background"]');
        if (card) {
            var h4 = card.querySelector('h4');
            if (h4) h4.textContent = 'Years of Service (' + scopeLabel(data) + ')';
        }
    }

    // Ticket 2.3.1.3: single-color age histogram, all agencies summed into one
    // dataset (mirrors the GS-9+ aggregate rewrite). Reads age_distribution
    // added by extract_fedscope_demographics.py v1.1.0. Bracket order and
    // labels follow the JSON (canonical A-K order); degrades gracefully if the
    // data predates the age_distribution key.
    function renderAgeChart(data) {
        var canvas = document.getElementById('age-aggregate-chart');
        if (!canvas || typeof Chart === 'undefined') return;

        var codes = activeCodes(data);
        if (!codes.length) return;
        var firstAgency = data.agencies[codes[0]];
        if (!firstAgency || !firstAgency.age_distribution) return;

        // Build the canonical bracket order from whichever active agency has
        // the most brackets present (State lacks the "Less than 20" bin, so the
        // first agency alone can miss a label). Preserve JSON order.
        var labels = [];
        var seen = {};
        for (var a = 0; a < codes.length; a++) {
            var ag = data.agencies[codes[a]];
            if (!ag || !ag.age_distribution) continue;
            ag.age_distribution.forEach(function (d) {
                if (d.code === 'Z' || d.code === 'REDACTED') return;
                if (!seen[d.code]) { seen[d.code] = d.label; }
            });
        }
        // Canonical age code order A..K.
        var ORDER = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
        var codeList = ORDER.filter(function (c) { return seen[c]; });
        labels = codeList.map(function (c) { return seen[c]; });

        // Sum each bracket across the active agencies.
        var totals = {};
        codeList.forEach(function (c) { totals[c] = 0; });
        for (var b = 0; b < codes.length; b++) {
            var agency = data.agencies[codes[b]];
            if (!agency || !agency.age_distribution) continue;
            agency.age_distribution.forEach(function (d) {
                if (Object.prototype.hasOwnProperty.call(totals, d.code)) {
                    totals[d.code] += (d.count || 0);
                }
            });
        }
        var values = codeList.map(function (c) { return totals[c]; });

        if (ageChart) ageChart.destroy();
        ageChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Employees',
                    data: values,
                    backgroundColor: '#2e5a87',
                    borderWidth: 0
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                return ctx.raw.toLocaleString() + ' employees';
                            }
                        }
                    }
                },
                scales: {
                    x: { ticks: { font: { size: 10 }, maxRotation: 45 }, title: { display: true, text: 'Age', font: { size: 11 } } },
                    y: {
                        ticks: { font: { size: 10 }, callback: function (v) { return window.formatAxisThousands(v); } },
                        title: { display: true, text: 'Employees', font: { size: 11 } }
                    }
                }
            }
        });

        var card = canvas.closest('div[style*="background"]');
        if (card) {
            var h4 = card.querySelector('h4');
            if (h4) h4.textContent = 'Age Distribution (' + scopeLabel(data) + ')';
        }
    }

    // --- Changes views ---

    // Ticket 2.3.2.1: GS-grade changes for the full workforce (all rendered
    // agencies summed into ONE net-change series per grade), matching the
    // aggregate age-changes chart. Red for losses, green for gains.
    function renderGSChangesChart(data) {
        var canvas = document.getElementById('gs-aggregate-chart');
        if (!canvas || typeof Chart === 'undefined') return;

        var codes = activeCodes(data);
        if (!codes.length) return;
        var firstAgency = data.agencies[codes[0]];
        if (!firstAgency || !firstAgency.gs_changes) return;

        // Grade label order from the first agency (GS-1..GS-15).
        var grades = firstAgency.gs_changes.map(function (g) { return g.grade; });
        var baseByGrade = {};
        var changeByGrade = {};
        grades.forEach(function (g) { baseByGrade[g] = 0; changeByGrade[g] = 0; });

        for (var a = 0; a < codes.length; a++) {
            var agency = data.agencies[codes[a]];
            if (!agency || !agency.gs_changes) continue;
            agency.gs_changes.forEach(function (g) {
                if (Object.prototype.hasOwnProperty.call(changeByGrade, g.grade)) {
                    changeByGrade[g.grade] += (g.change || 0);
                    baseByGrade[g.grade] += (g.baseline || 0);
                }
            });
        }

        var changes = grades.map(function (g) { return changeByGrade[g]; });
        var colors = changes.map(function (v) { return v < 0 ? '#dc2626' : '#059669'; });

        if (gsChart) gsChart.destroy();
        gsChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: grades,
                datasets: [{ data: changes, backgroundColor: colors, borderWidth: 0 }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                var val = ctx.raw;
                                var sign = val >= 0 ? '+' : '';
                                var g = grades[ctx.dataIndex];
                                var base = baseByGrade[g] || 0;
                                var pct = base ? (val / base * 100).toFixed(1) : '0.0';
                                return sign + val.toLocaleString() + ' employees (' + sign + pct + '%)';
                            }
                        }
                    }
                },
                scales: {
                    x: { ticks: { font: { size: 10 } }, title: { display: true, text: 'GS Grade', font: { size: 11 } } },
                    y: {
                        ticks: {
                            font: { size: 10 },
                            callback: function (v) {
                                var sign = v >= 0 ? '+' : '';
                                return sign + (v / 1000).toFixed(1) + 'k';
                            }
                        },
                        title: { display: true, text: 'Change (Jan 2025 to October 2026)', font: { size: 11 } }
                    }
                }
            }
        });

        var card = canvas.closest('div[style*="background"]');
        if (card) {
            var h4 = card.querySelector('h4');
            if (h4) h4.textContent = 'GS Grade Changes (' + scopeLabel(data) + ')';
        }
    }

    // Ticket 2.3.2.1: age-bracket changes for the full workforce (all 15
    // agencies summed), replacing the old top-12 subagency-movers chart.
    // One net-change bar per age bracket (baseline Jan 2025 -> current May
    // 2026), red for losses, green for gains. Reuses the tenure canvas in the
    // changes view.
    function renderAgeChangesChart(data) {
        var canvas = document.getElementById('tenure-aggregate-chart');
        if (!canvas || typeof Chart === 'undefined') return;

        var ORDER = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
        var codes = activeCodes(data);
        var labelByCode = {};
        var totals = {};
        for (var a = 0; a < codes.length; a++) {
            var agency = data.agencies[codes[a]];
            if (!agency || !agency.age_changes) continue;
            agency.age_changes.forEach(function (d) {
                if (ORDER.indexOf(d.code) === -1) return;
                labelByCode[d.code] = d.label;
                if (!totals[d.code]) totals[d.code] = { baseline: 0, current: 0 };
                totals[d.code].baseline += (d.baseline || 0);
                totals[d.code].current += (d.current || 0);
            });
        }

        var codeList = ORDER.filter(function (c) { return totals[c]; });
        var labels = codeList.map(function (c) { return labelByCode[c]; });
        var changes = codeList.map(function (c) { return totals[c].current - totals[c].baseline; });
        var basForPct = codeList.map(function (c) { return totals[c].baseline; });
        var colors = changes.map(function (v) { return v < 0 ? '#dc2626' : '#059669'; });

        if (tenureChart) tenureChart.destroy();
        tenureChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    data: changes,
                    backgroundColor: colors,
                    borderWidth: 0
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                var v = ctx.raw;
                                var sign = v >= 0 ? '+' : '';
                                var base = basForPct[ctx.dataIndex] || 0;
                                var pct = base ? (v / base * 100).toFixed(1) : '0.0';
                                return sign + v.toLocaleString() + ' employees (' + sign + pct + '%)';
                            }
                        }
                    }
                },
                scales: {
                    x: { ticks: { font: { size: 10 }, maxRotation: 45 }, title: { display: true, text: 'Age', font: { size: 11 } } },
                    y: {
                        ticks: {
                            font: { size: 10 },
                            callback: function (v) {
                                var sign = v >= 0 ? '+' : '';
                                return sign + (v / 1000).toFixed(1) + 'k';
                            }
                        },
                        title: { display: true, text: 'Change (Jan 2025 to October 2026)', font: { size: 11 } }
                    }
                }
            }
        });

        var card = canvas.closest('div[style*="background"]');
        if (card) {
            var h4 = card.querySelector('h4');
            if (h4) h4.textContent = 'Age Distribution Changes (' + scopeLabel(data) + ')';
        }
    }

    // Tickets 2.4.2 (separations) and 2.4.3 (accessions): a shared horizontal
    // STACKED bar. Bars are agencies (or, when one is drilled into, its
    // first-level subagencies); each bar is stacked by the data file's native
    // category_order/category_labels. Default = the top FLOW_TOP_N agencies
    // federal-wide by total flow. Both charts read the same JSON shape
    // (grand_totals + agencies[].totals + agencies[].subagencies[].totals),
    // produced by build_{separations,accessions}_by_agency.py from OPM's
    // record-level cubes (Apr 2024 - Mar 2025). Only the colors, x-axis label,
    // noun, DOM ids, and drill state differ, so one renderer serves both.
    var FLOW_TOP_N = 15; // how many agencies to show in the federal-wide default

    // Per-chart config. `state` holds the drill selection ({agency: code|null}),
    // kept per chart so the two cards drill independently.
    var sepState = { agency: null };
    var accState = { agency: null };
    var SEPARATIONS_CFG = {
        chartKey: 'separations',
        noun: 'Separations',
        state: sepState,
        colors: {
            rif: '#b91c1c',        // Reduction in Force (RIF) - deep red, the salient one
            retirement: '#2563eb', // Retirement (voluntary + early-out + other)
            quit: '#f59e0b',       // Quit / Resignation
            transfer: '#8b5cf6',   // Transfer out (individual + mass)
            other: '#6b7280'       // Other / Termination
        }
    };
    var ACCESSIONS_CFG = {
        chartKey: 'accessions',
        noun: 'Accessions',
        state: accState,
        colors: {
            competitive: '#2563eb', // Competitive Service new hire
            excepted: '#f59e0b',    // Excepted Service new hire
            ses: '#b91c1c',         // SES new hire - the salient, tiny one
            transfer: '#8b5cf6'     // Transfer in
        }
    };

    function flowTitleCase(s) {
        return String(s).toLowerCase().replace(/\b\w/g, function (m) { return m.toUpperCase(); });
    }

    // Shared with js/headcount-over-time.js (DATA.68 step 4), which loads after
    // this file: one title-casing rule. That chart takes its agency list from
    // window.CFO_ACT (the 24); the old window.TRACKED_AGENCY_ORDER (15) was
    // removed in batch B2b.
    window.flowTitleCase = flowTitleCase;

    // The y-axis was taking 208px of a 483px canvas (43%) to print names like
    // "Department Of Health And Human Services", leaving less than half the card
    // for the data. Shorten the TICK only; the full name stays on the bar's
    // label and so still appears in the tooltip title.
    var FLOW_TICK_MAX = 24;

    function flowShortLabel(s) {
        var t = String(s).replace(/^Department Of (The )?/i, '');
        if (t.length > FLOW_TICK_MAX) t = t.slice(0, FLOW_TICK_MAX - 1).replace(/[ ,]+$/, '') + '…';
        return t;
    }

    // Build the {name, totals, total} bar list: either the top-N agencies
    // (federal-wide default) or the drilled agency's subagencies.
    function flowBars(data, state) {
        if (state.agency) {
            var agency = null;
            for (var i = 0; i < data.agencies.length; i++) {
                if (data.agencies[i].agency_code === state.agency) { agency = data.agencies[i]; break; }
            }
            if (!agency) { state.agency = null; return flowBars(data, state); }
            return (agency.subagencies || []).slice(0, FLOW_TOP_N).map(function (s) {
                return { name: s.name, totals: s.totals, total: s.total };
            });
        }
        return data.agencies.slice(0, FLOW_TOP_N).map(function (a) {
            return { code: a.agency_code, name: a.name, totals: a.totals, total: a.total };
        });
    }

    function flowAgencyName(data, state) {
        for (var i = 0; i < data.agencies.length; i++) {
            if (data.agencies[i].agency_code === state.agency) return data.agencies[i].name;
        }
        return '';
    }

    // The card's own agency drill-down selector. "All agencies (federal-wide)"
    // is the default; picking an agency swaps the bars to its subagencies.
    function populateFlowDrill(data, cfg) {
        var sel = document.getElementById(cfg.chartKey + '-agency-select');
        if (!sel) return;
        if (!sel.options.length) {
            var opts = ['<option value="">All agencies (federal-wide)</option>'];
            data.agencies.forEach(function (a) {
                opts.push('<option value="' + a.agency_code + '">'
                    + flowTitleCase(a.name) + ' (' + a.total.toLocaleString() + ')</option>');
            });
            sel.innerHTML = opts.join('');
            sel.addEventListener('change', function () {
                cfg.state.agency = sel.value || null;
                renderFlowChart(data, cfg);
            });
        }
        sel.value = cfg.state.agency || '';
    }

    function renderFlowChart(data, cfg) {
        var canvas = document.getElementById(cfg.chartKey + '-chart');
        if (!canvas || typeof Chart === 'undefined' || !data) return;
        var order = data.category_order || Object.keys(cfg.colors);
        var catLabels = data.category_labels || {};

        var bars = flowBars(data, cfg.state);
        // Largest-total agency first, but Chart.js y-axis draws bottom-up, so the
        // largest ends up at the bottom; reverse so #1 sits at the top.
        bars = bars.slice().reverse();
        var labels = bars.map(function (b) { return flowTitleCase(b.name); });

        var datasets = order.map(function (cat) {
            return {
                label: catLabels[cat] || cat,
                data: bars.map(function (b) { return (b.totals && b.totals[cat]) || 0; }),
                backgroundColor: cfg.colors[cat] || '#9ca3af',
                borderWidth: 0
            };
        });

        // Bar pitch was 21-24px at the fixed 460px height, with zero headroom:
        // drilling into an agency can swap in another full-length subagency
        // list, and a fixed pixel height means the squeeze never eases. Size the
        // wrapper from the actual bar count instead. maintainAspectRatio is
        // false, so the canvas fills whatever height we set here.
        var wrap = canvas.parentElement;
        if (wrap) wrap.style.height = (bars.length * 30 + 130) + 'px';

        if (flowCharts[cfg.chartKey]) flowCharts[cfg.chartKey].destroy();
        flowCharts[cfg.chartKey] = new Chart(canvas, {
            type: 'bar',
            data: { labels: labels, datasets: datasets },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'bottom', labels: { font: { size: 10 }, boxWidth: 12 } },
                    tooltip: {
                        callbacks: {
                            // The y-axis tick is abbreviated (see flowShortLabel);
                            // the tooltip must carry the unabbreviated name so no
                            // agency is only ever shown truncated.
                            title: function (items) {
                                return (items && items.length) ? items[0].label : '';
                            },
                            label: function (ctx) {
                                return ctx.dataset.label + ': ' + ctx.raw.toLocaleString();
                            },
                            footer: function (items) {
                                var total = 0;
                                for (var i = 0; i < items.length; i++) total += items[i].raw;
                                return 'Total: ' + total.toLocaleString();
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        stacked: true,
                        ticks: { font: { size: 10 }, callback: function (v) { return window.formatAxisThousands(v); } },
                        title: { display: true, text: cfg.noun + ' (Apr 2024 - Mar 2025)', font: { size: 11 } }
                    },
                    y: {
                        stacked: true,
                        ticks: {
                            font: { size: 10 },
                            callback: function (v, i) {
                                return flowShortLabel(labels[i] != null ? labels[i] : v);
                            }
                        }
                    }
                }
            }
        });

        var heading = document.getElementById(cfg.chartKey + '-heading');
        if (heading) {
            heading.textContent = cfg.state.agency
                ? cfg.noun + ' by Subagency (' + flowTitleCase(flowAgencyName(data, cfg.state)) + ')'
                : cfg.noun + ' by Agency (Top ' + Math.min(FLOW_TOP_N, data.agencies.length) + ', Federal-wide)';
        }
        renderFlowSubPixelNote(data, cfg);
        populateFlowDrill(data, cfg);
    }

    // A category can be real, legended, and still unrenderable: RIF is 69 of
    // 230,181 separations (0.03%), which at this chart's width is a bar about a
    // tenth of a pixel wide. A colored legend swatch with no visible bar reads
    // as broken or suppressed data, especially on a category as loaded as RIF.
    // So state the magnitude in words. Computed from grand_totals rather than
    // hardcoded, so it stays true across data refreshes and covers whichever
    // categories happen to be sub-pixel (SES on the accessions chart is 0.29%).
    var FLOW_SUBPIXEL_MAX_SHARE = 0.005; // 0.5% of the grand total

    function renderFlowSubPixelNote(data, cfg) {
        var el = document.getElementById(cfg.chartKey + '-subpixel-note');
        if (!el) return;
        var totals = data.grand_totals || {};
        var grand = data.grand_total || 0;
        if (!grand) { el.textContent = ''; return; }

        var catLabels = data.category_labels || {};
        var order = data.category_order || Object.keys(totals);
        var tiny = order.filter(function (cat) {
            return (totals[cat] || 0) / grand < FLOW_SUBPIXEL_MAX_SHARE;
        });
        if (!tiny.length) { el.textContent = ''; return; }

        var parts = tiny.map(function (cat) {
            var n = totals[cat] || 0;
            var pct = (n / grand) * 100;
            // Below 0.1% two decimals stop being informative; say "under 0.1%".
            var pctText = pct >= 0.1 ? pct.toFixed(2) + '%' : 'under 0.1%';
            return (catLabels[cat] || cat) + ': ' + n.toLocaleString()
                + ' of ' + grand.toLocaleString() + ' (' + pctText + ')';
        });
        el.textContent = 'Too small to see in the bars, so stated here: '
            + parts.join('; ') + '. These categories are in the data and in the '
            + 'tooltips; at this scale their segments are narrower than one pixel.';
    }

    // Thin wrappers so switchView reads naturally and the ticket intent is clear.
    function renderSeparationsChart(data) { renderFlowChart(data, SEPARATIONS_CFG); }
    function renderAccessionsChart(data) { renderFlowChart(data, ACCESSIONS_CFG); }

    // ------------------------------------------------------------------
    // DER.5: exit demographics. Same grammar as the flow charts above
    // (horizontal stacked bars, same 5 separation categories and palette)
    // but the bars are AGE BRACKETS or GS GRADES of the people separating,
    // with the flow charts' own drill-into-agency pattern. Data:
    // data/separations_demographics.json (same record cube as 2.4.2).
    // ------------------------------------------------------------------
    var exitState = { agency: null, dim: 'age' };

    function exitDemoBlock(data) {
        if (exitState.agency) {
            for (var i = 0; i < data.agencies.length; i++) {
                if (data.agencies[i].agency_code === exitState.agency) {
                    return data.agencies[i];
                }
            }
            exitState.agency = null;
        }
        return { name: '', age: data.federal.age, grade: data.federal.grade };
    }

    function wireExitDemoControls() {
        if (!exitDemoData) return;
        var dimBtns = document.querySelectorAll('.exitdemo-toggle');
        function setActiveDim(dim) {
            dimBtns.forEach(function (b) {
                var on = b.getAttribute('data-dim') === dim;
                b.classList.toggle('active', on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
        }
        dimBtns.forEach(function (btn) {
            btn.addEventListener('click', function () {
                exitState.dim = btn.getAttribute('data-dim');
                setActiveDim(exitState.dim);
                renderExitDemoChart(exitDemoData);
            });
        });
        setActiveDim(exitState.dim);

        var sel = document.getElementById('exitdemo-agency-select');
        if (sel && !sel.options.length) {
            var opts = ['<option value="">All agencies (federal-wide)</option>'];
            exitDemoData.agencies.forEach(function (a) {
                opts.push('<option value="' + a.agency_code + '">'
                    + flowTitleCase(a.name) + ' (' + a.total.toLocaleString() + ')</option>');
            });
            sel.innerHTML = opts.join('');
            sel.addEventListener('change', function () {
                exitState.agency = sel.value || null;
                renderExitDemoChart(exitDemoData);
            });
        }
    }

    function renderExitDemoChart(data) {
        var canvas = document.getElementById('exitdemo-chart');
        if (!canvas || typeof Chart === 'undefined' || !data) return;

        var dim = exitState.dim === 'grade' ? 'grade' : 'age';
        var block = exitDemoBlock(data);
        var cells = block[dim] || {};
        var order = (dim === 'age' ? data.age_order : data.grade_order) || Object.keys(cells);
        var dimLabels = (dim === 'age' ? data.age_labels : data.grade_labels) || {};
        var catOrder = data.category_order || [];
        var catLabels = data.category_labels || {};

        // Keep the canonical ordering (youngest at top / GS-1 at top); only
        // rows that exist in this scope are drawn.
        var rows = order.filter(function (k) {
            var c = cells[k];
            if (!c) return false;
            for (var cat in c) { if (c[cat]) return true; }
            return false;
        });
        var labels = rows.map(function (k) { return dimLabels[k] || k; });

        var datasets = catOrder.map(function (cat) {
            return {
                label: catLabels[cat] || cat,
                data: rows.map(function (k) { return (cells[k] && cells[k][cat]) || 0; }),
                backgroundColor: SEPARATIONS_CFG.colors[cat] || '#9ca3af',
                borderWidth: 0
            };
        });

        var wrap = canvas.parentElement;
        if (wrap) wrap.style.height = (rows.length * 30 + 130) + 'px';

        if (exitDemoChart) exitDemoChart.destroy();
        exitDemoChart = new Chart(canvas, {
            type: 'bar',
            data: { labels: labels, datasets: datasets },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'bottom', labels: { font: { size: 10 }, boxWidth: 12 } },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                return ctx.dataset.label + ': ' + ctx.raw.toLocaleString();
                            },
                            footer: function (items) {
                                var total = 0;
                                for (var i = 0; i < items.length; i++) total += items[i].raw;
                                return 'Total: ' + total.toLocaleString();
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        stacked: true,
                        ticks: { font: { size: 10 }, callback: function (v) { return window.formatAxisThousands(v); } },
                        title: { display: true, text: 'Separations (Apr 2024 - Mar 2025)', font: { size: 11 } }
                    },
                    y: { stacked: true, ticks: { font: { size: 10 } } }
                }
            }
        });

        var heading = document.getElementById('exitdemo-heading');
        if (heading) {
            var dimWord = dim === 'age' ? 'Age' : 'GS Grade';
            heading.textContent = exitState.agency
                ? 'Who Is Exiting: ' + dimWord + ' (' + flowTitleCase(block.name) + ')'
                : 'Who Is Exiting: ' + dimWord + ' of Separations (Federal-wide)';
        }
    }

    // ------------------------------------------------------------------
    // DER.6: experience structure (snapshot companion to DER.5). Same
    // grammar, but a stock instead of a flow: bars are age brackets of the
    // CURRENT workforce, stacked by years-of-service band on a sequential
    // single-hue ramp (light = newest, dark = most tenured). Follows the
    // section's main agency dropdown (the 24 CFO Act agencies). Data:
    // data/age_tenure_crosstab.json, reconciled with the snapshot exactly.
    // ------------------------------------------------------------------
    var AGE_TENURE_COLORS = {
        lt5: '#93c5fd',
        y5_14: '#3b82f6',
        y15_24: '#1d4ed8',
        ge25: '#1e3a8a',
        unknown: '#9ca3af'
    };

    function renderAgeTenureChart(data) {
        var canvas = document.getElementById('age-tenure-chart');
        if (!canvas || typeof Chart === 'undefined' || !data) return;

        var codes = activeCodes(data);
        if (!codes.length) return;
        var bandOrder = data.band_order || [];
        var bandLabels = data.band_labels || {};
        var order = data.age_order || [];
        var ageLabels = data.age_labels || {};

        // Sum the selected agencies' cells per bracket x band.
        var cells = {};
        order.forEach(function (a) {
            cells[a] = {};
            bandOrder.forEach(function (b) { cells[a][b] = 0; });
        });
        codes.forEach(function (code) {
            var ag = data.agencies[code];
            if (!ag) return;
            for (var a in ag.age) {
                for (var b in ag.age[a]) {
                    if (cells[a] && b in cells[a]) cells[a][b] += ag.age[a][b];
                }
            }
        });

        var rows = order.filter(function (a) {
            for (var b in cells[a]) { if (cells[a][b]) return true; }
            return false;
        });
        var labels = rows.map(function (a) { return ageLabels[a] || a; });

        var datasets = bandOrder.map(function (b) {
            return {
                label: bandLabels[b] || b,
                data: rows.map(function (a) { return cells[a][b] || 0; }),
                backgroundColor: AGE_TENURE_COLORS[b] || '#9ca3af',
                borderWidth: 0
            };
        });

        var wrap = canvas.parentElement;
        if (wrap) wrap.style.height = (rows.length * 30 + 130) + 'px';

        if (ageTenureChart) ageTenureChart.destroy();
        ageTenureChart = new Chart(canvas, {
            type: 'bar',
            data: { labels: labels, datasets: datasets },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'bottom', labels: { font: { size: 10 }, boxWidth: 12 } },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                return ctx.dataset.label + ': ' + ctx.raw.toLocaleString();
                            },
                            footer: function (items) {
                                var total = 0;
                                for (var i = 0; i < items.length; i++) total += items[i].raw;
                                return 'Total: ' + total.toLocaleString();
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        stacked: true,
                        ticks: { font: { size: 10 }, callback: function (v) { return window.formatAxisThousands(v); } },
                        title: { display: true, text: 'Employees (October 2026)', font: { size: 11 } }
                    },
                    y: { stacked: true, ticks: { font: { size: 10 } } }
                }
            }
        });

        var heading = document.getElementById('age-tenure-heading');
        if (heading) {
            heading.textContent = 'Experience Structure: Age x Years of Service ('
                + scopeLabel(data) + ')';
        }
    }

    // Ticket 2.3.2.2: the 15 largest occupational-series changes by magnitude,
    // federal-wide (all agencies), Jan 2025 -> October 2026. Horizontal bars
    // (occupation titles are long); red for losses, green for gains; ranked by
    // absolute change (as delivered by build_fedscope_occupation_changes.py).
    function renderOccChangesChart(data) {
        var canvas = document.getElementById('occ-changes-chart');
        if (!canvas || typeof Chart === 'undefined') return;
        var rows = (data && data.top_changes) || [];
        if (!rows.length) return;

        // Title-case the ALL-CAPS occupation titles for readability.
        function titleCase(s) {
            return String(s).toLowerCase().replace(/\b\w/g, function (m) { return m.toUpperCase(); });
        }

        // Same bar-pitch rule as the flow charts (see renderFlowChart): occupation
        // titles are long, so a cramped pitch is where they start colliding.
        var occWrap = canvas.parentElement;
        if (occWrap) occWrap.style.height = (rows.length * 30 + 130) + 'px';

        var labels = rows.map(function (r) { return titleCase(r.title); });
        var changes = rows.map(function (r) { return r.change; });
        var colors = changes.map(function (v) { return v < 0 ? '#dc2626' : '#059669'; });

        if (occChangesChart) occChangesChart.destroy();
        occChangesChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{ data: changes, backgroundColor: colors, borderWidth: 0 }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                var r = rows[ctx.dataIndex];
                                var sign = r.change >= 0 ? '+' : '';
                                var pctTxt = (r.pct === null || typeof r.pct === 'undefined')
                                    ? 'new'
                                    : sign + r.pct + '%';
                                return sign + r.change.toLocaleString() + ' (' + pctTxt + '): '
                                    + r.baseline.toLocaleString() + ' → ' + r.current.toLocaleString();
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: {
                            font: { size: 10 },
                            callback: function (v) {
                                return window.formatAxisThousands(v, { plus: true });
                            }
                        },
                        title: { display: true, text: 'Change in employees (Jan 2025 to October 2026)', font: { size: 11 } }
                    },
                    y: { ticks: { font: { size: 10 } } }
                }
            }
        });

        var heading = document.getElementById('occ-changes-heading');
        if (heading) {
            heading.textContent = 'Largest Occupation Changes (Federal-wide, Jan 2025 to October 2026)';
        }
    }

    // PM.20: union-represented positions per agency, from the FedScope
    // bargaining_unit_status field (data/bargaining_unit_status.json).
    // Independent fetch so a failure here cannot take down the main
    // demographics init.
    //
    // B2a ([internal note, not in this copy]): one bar per CFO Act agency, from
    // window.CFO_ACT (js/shared/cfo-act.js). scripts/extract_bargaining_unit.py
    // keys departments by the 2026 cube's department_code, which is the FedScope
    // code for every agency except Defense: the cube codes all of Defense as
    // 'DOD' (its total for the snapshot month equals DD in headcount_monthly.json, where
    // AR, NV and AF are folded into DD, as in the canonical fedscope_components).
    // Any of the 24 absent from the file is named by the coverage note.
    function buDeptCodes() {
        var C = window.CFO_ACT;
        if (!C || !C.order) return [];
        return C.order.map(function (k) { return k === 'defense' ? 'DOD' : C.byKey[k].fedscope; });
    }
    window.BargainingUnitCodes = buDeptCodes;

    async function initBargainingUnit() {
        var canvas = document.getElementById('bargaining-unit-chart');
        if (!canvas || typeof Chart === 'undefined') return;
        var data;
        try {
            var resp = await fetch('data/bargaining_unit_status.json');
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            data = await resp.json();
        } catch (e) {
            console.warn('Bargaining unit data unavailable:', e);
            return;
        }

        var codes = buDeptCodes().filter(function (c) { return data.departments[c]; });
        // OPM redacts the status for some agencies (scripts/extract_bargaining_unit.py):
        // pct_in_unit is over published rows, and null where most rows are redacted.
        // Those agencies go last with no bar.
        var rows = codes
            .map(function (c) { return data.departments[c]; })
            .sort(function (a, b) {
                if (a.pct_in_unit === null || b.pct_in_unit === null) return (a.pct_in_unit === null) - (b.pct_in_unit === null);
                return b.pct_in_unit - a.pct_in_unit;
            });
        var gov = data.governmentwide;
        var month = data.snapshot_label || data.snapshot;

        var noteEl = document.getElementById('bargaining-unit-coverage');
        if (noteEl && window.CFO_ACT && window.CFO_ACT.coverageNote) {
            window.CFO_ACT.coverageNote(noteEl, codes.map(function (c) { return c === 'DOD' ? 'defense' : c; }),
                { source: 'the bargaining unit data' });
        }
        // USAID (plan open question 5; default: keep it with a note).
        var usaid = data.departments.AM;
        var usaidEl = document.getElementById('bargaining-unit-usaid-note');
        if (usaid && usaidEl) {
            usaidEl.textContent = 'USAID was folded into the State Department during 2025, so its bar covers only '
                + usaid.total.toLocaleString('en-US') + ' employees.';
            usaidEl.hidden = false;
        }

        function titleCase(s) {
            return s.toLowerCase().replace(/\b[a-z]/g, function (m) { return m.toUpperCase(); })
                .replace(/\bOf\b/g, 'of').replace(/\bAnd\b/g, 'and').replace(/\bThe\b/g, 'the')
                .replace(/\bU\.s\./g, 'U.S.');
        }

        function redactedNote(r) {
            if (r.pct_in_unit === null) return ': status not published by OPM';
            return r.pct_redacted >= 5 ? ', ' + Math.round(r.pct_redacted) + '% not published' : '';
        }
        var govLabel = gov.redacted
            ? 'All federal, where published (' + (gov.published / 1e6).toFixed(2) + 'M of ' + (gov.total / 1e6).toFixed(2) + 'M)'
            : 'All federal (' + (gov.total / 1e6).toFixed(2) + 'M employees)';
        var labels = [govLabel]
            .concat(rows.map(function (r) {
                return titleCase(r.name) + ' (' + r.total.toLocaleString() + redactedNote(r) + ')';
            }));
        var values = [gov.pct_in_unit].concat(rows.map(function (r) { return r.pct_in_unit; }));
        var colors = ['#1a1a1a'].concat(rows.map(function () { return '#2e5a87'; }));

        new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{ data: values, backgroundColor: colors }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                var r = ctx.dataIndex === 0 ? gov : rows[ctx.dataIndex - 1];
                                var of = r.published === undefined ? r.total : r.published;
                                return ctx.parsed.x + '% in a certified unit (' +
                                    r.in_unit.toLocaleString() + ' of ' + of.toLocaleString() + ' with published status)';
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        min: 0, max: 100,
                        title: { display: true, text: '% of employees in a certified bargaining unit (' + month + ')', font: { size: 11 } },
                        ticks: { callback: function (v) { return v + '%'; } }
                    },
                    y: { ticks: { font: { size: 10 } } }
                }
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
        document.addEventListener('DOMContentLoaded', initBargainingUnit);
    } else {
        init();
        initBargainingUnit();
    }
})();
