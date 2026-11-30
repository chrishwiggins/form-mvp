/**
 * OPM Job Types Display (standalone)
 * Renders FedScope occupational breakdown into #occupations-container.
 * Self-contained IIFE; does not depend on federal-app.js globals.
 *
 * Data sources:
 *   data/fedscope_occupations.json         (August 2026 snapshot; drives the
 *                                            federal-wide top-15 chart, 2.3.1.4)
 *   data/agency_occupation_changes.json    (per-agency top-15 + change vs
 *                                            Jan 2025 baseline, ticket 2.5)
 */
(function () {
    'use strict';

    function escapeHtml(text) {
        if (!text) return '';
        var d = document.createElement('div');
        d.textContent = text;
        return d.innerHTML;
    }

    function formatTitle(title) {
        var cleaned = title.replace(/^\d{4}-/, '');
        return escapeHtml(
            cleaned.split(' ').map(function (w) {
                return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
            }).join(' ')
        );
    }

    // Ticket 2.5: agency-dropdown-driven Job Types table with a change column.
    // Data is data/agency_occupation_changes.json (per-agency current top-15 +
    // Jan 2025 baseline + change). currentAgency tracks the selected code.
    var changesData = null;
    var currentAgency = null;

    // The 24 CFO Act agencies in statutory order, as primary FedScope codes
    // (the data file's keys; Defense = DD), from window.CFO_ACT
    // (js/shared/cfo-act.js, generated from data/cfo_act_agencies.json).
    // Batch B2b of [internal note, not in this copy]; until 2026-10-04 a private list of
    // 15. Without cfo-act.js on the page, whatever the data file holds.
    var CFO = (window.CFO_ACT && window.CFO_ACT.agencies) ? window.CFO_ACT : null;
    // The table opens on Agriculture (REL.tgF.6, PI (WashU) 2026-11-11).
    var DEFAULT_AGENCY = 'AG';

    function agencyCodes(data) {
        if (!CFO) return Object.keys(data.agencies);
        return CFO.agencies
            .map(function (a) { return a.fedscope; })
            .filter(function (c) { return data.agencies[c]; });
    }

    function populateAgencyDropdown(data) {
        var sel = document.getElementById('occupations-agency-select');
        if (!sel) return;
        var codes = agencyCodes(data);
        if (!currentAgency && codes.length) {
            currentAgency = codes.indexOf(DEFAULT_AGENCY) >= 0 ? DEFAULT_AGENCY : codes[0];
        }
        var noteEl = document.getElementById('occupations-coverage');
        if (noteEl && CFO && CFO.coverageNote) {
            CFO.coverageNote(noteEl, Object.keys(data.agencies), { source: 'the OPM FedScope cube' });
        }
        var opts = codes.map(function (c) {
            var a = data.agencies[c];
            var sel2 = c === currentAgency ? ' selected' : '';
            return '<option value="' + c + '"' + sel2 + '>' + escapeHtml(a.name)
                + ' (' + a.current_total.toLocaleString() + ')</option>';
        });
        sel.innerHTML = opts.join('');
        sel.addEventListener('change', function () {
            currentAgency = sel.value;
            renderAgencyTable();
        });
    }

    function renderAgencyTable() {
        var container = document.getElementById('occupations-container');
        if (!container || !changesData) return;
        var agency = changesData.agencies[currentAgency];
        if (!agency) {
            container.innerHTML = '<p style="color:#6b7280;">No occupational data for this agency.</p>';
            return;
        }
        var net = agency.current_total - agency.baseline_total;
        var netSign = net >= 0 ? '+' : '';
        var baseLabel = ({ '2024-09': 'Sep 2024', '2025-01': 'Jan 2025' })[changesData.baseline_date] || changesData.baseline_date;

        container.innerHTML =
            '<div style="background: white; border: 1px solid #d1d5db; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 2px rgba(0,0,0,0.05);">'
            + '<div style="padding: 16px; background: #f9fafb; border-bottom: 1px solid #e5e7eb;">'
            + '<div style="font-size: 16px; font-weight: 700; color: #1e40af;">' + escapeHtml(agency.name) + '</div>'
            + '<div style="font-size: 13px; color: #6b7280; margin-top: 4px;">'
            + agency.current_total.toLocaleString() + ' employees (August 2026) &bull; '
            + agency.unique_occupations + ' unique job types &bull; '
            + 'net change since ' + baseLabel + ': <span style="color:' + (net < 0 ? '#dc2626' : '#059669') + ';font-weight:600;">'
            + netSign + net.toLocaleString() + '</span>'
            + '</div>'
            // Open question 5 default (B2a/B2b): USAID stays one of the 24, with a note.
            + (currentAgency === 'AM'
                ? '<div style="font-size: 12px; color: #6b7280; margin-top: 4px;">USAID was folded into the State Department during 2025, so the August 2026 cube holds only a small remnant of it.</div>'
                : '')
            + '</div>'
            + '<div style="padding: 16px; overflow-x: auto;">'
            + renderTable(agency.top_occupations, baseLabel)
            + '</div>'
            + '</div>';
    }

    function renderTable(occupations, baseLabel) {
        var rows = occupations.map(function (occ) {
            var barWidth = Math.min(occ.percentage * 3, 100);
            var change = occ.change;
            var chSign = change >= 0 ? '+' : '';
            var chColor = change < 0 ? '#dc2626' : (change > 0 ? '#059669' : '#6b7280');
            var pctTxt = (occ.pct === null || typeof occ.pct === 'undefined')
                ? 'new'
                : chSign + occ.pct + '%';
            return '<tr style="border-bottom: 1px solid #f3f4f6;">'
                + '<td style="padding: 8px 4px; color: #9ca3af;">' + occ.rank + '</td>'
                + '<td style="padding: 8px 4px;">'
                + '<div style="color: #1f2937;">' + formatTitle(occ.title) + '</div>'
                + '<div style="font-size: 12px; color: #6b7280;">' + escapeHtml(occ.family) + '</div>'
                + '</td>'
                + '<td style="padding: 8px 4px; text-align: right; font-weight: 500; color: #374151;">' + occ.current.toLocaleString() + '</td>'
                + '<td style="padding: 8px 4px; text-align: right; white-space: nowrap;">'
                + '<span style="color: ' + chColor + '; font-weight: 600;">' + chSign + change.toLocaleString() + '</span>'
                + '<span style="color: #9ca3af; font-size: 12px; margin-left: 6px;">' + pctTxt + '</span>'
                + '</td>'
                + '<td style="padding: 8px 4px; text-align: right;">'
                + '<div style="display: flex; align-items: center; justify-content: flex-end; gap: 8px;">'
                + '<div style="width: 64px; background: #e5e7eb; border-radius: 9999px; height: 8px;">'
                + '<div style="background: #1e40af; height: 8px; border-radius: 9999px; width: ' + barWidth + '%;"></div>'
                + '</div>'
                + '<span style="color: #1e40af; font-weight: 500; width: 48px; text-align: right;">' + occ.percentage.toFixed(1) + '%</span>'
                + '</div>'
                + '</td>'
                + '</tr>';
        }).join('');

        return '<table style="width: 100%; font-size: 14px; border-collapse: collapse;">'
            + '<thead><tr style="border-bottom: 1px solid #e5e7eb; text-align: left;">'
            + '<th style="padding-bottom: 8px; color: #6b7280; font-weight: 500; width: 32px;">#</th>'
            + '<th style="padding-bottom: 8px; color: #6b7280; font-weight: 500;">Job Type</th>'
            + '<th style="padding-bottom: 8px; color: #6b7280; font-weight: 500; text-align: right;">Employees (August 2026)</th>'
            + '<th style="padding-bottom: 8px; color: #6b7280; font-weight: 500; text-align: right; width: 130px;">Change since ' + escapeHtml(baseLabel) + '</th>'
            + '<th style="padding-bottom: 8px; color: #6b7280; font-weight: 500; text-align: right; width: 140px;">% of Agency</th>'
            + '</tr></thead>'
            + '<tbody>' + rows + '</tbody></table>';
    }

    var federalChart = null;

    // Ticket 2.3.1.4: horizontal bar chart of the top-15 occupational series
    // for the FULL federal government (all agencies), from data.federal_wide.
    // Degrades gracefully if the canvas is absent, Chart.js is missing, or the
    // data predates the federal_wide block.
    function renderFederalChart(federalWide) {
        var canvas = document.getElementById('federal-occupations-chart');
        if (!canvas || typeof Chart === 'undefined') return;
        if (!federalWide || !federalWide.top_occupations || !federalWide.top_occupations.length) return;

        var occs = federalWide.top_occupations;  // already rank-sorted desc
        var labels = occs.map(function (o) { return formatTitle(o.title); });
        var values = occs.map(function (o) { return o.employees; });
        var pcts = occs.map(function (o) { return o.percentage; });

        if (federalChart) federalChart.destroy();
        federalChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Employees',
                    data: values,
                    backgroundColor: '#1e40af',
                    borderRadius: 3
                }]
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
                                return ctx.raw.toLocaleString() + ' employees (' + pcts[ctx.dataIndex].toFixed(1) + '% of federal workforce)';
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        beginAtZero: true,
                        title: { display: true, text: 'Current employees (full federal government)' },
                        ticks: { callback: function (v) { return v >= 1000 ? (v / 1000) + 'k' : v; } }
                    },
                    y: { ticks: { font: { size: 11 } } }
                }
            }
        });
    }

    function init() {
        var container = document.getElementById('occupations-container');
        var chartCanvas = document.getElementById('federal-occupations-chart');
        if (!container && !chartCanvas) return;

        if (container) container.innerHTML = '<p style="color:#6b7280;">Loading job types...</p>';

        // The federal-wide chart (2.3.1.4) reads the current-month snapshot; the
        // per-agency table (2.5) reads the change file. Fetch both.
        Promise.all([
            fetch('data/fedscope_occupations.json').then(function (r) { return r.ok ? r.json() : null; }),
            fetch('data/agency_occupation_changes.json').then(function (r) { return r.ok ? r.json() : null; })
        ]).then(function (results) {
            var snapshot = results[0];
            changesData = results[1];

            if (snapshot) renderFederalChart(snapshot.federal_wide);

            if (container) {
                if (changesData && changesData.agencies) {
                    populateAgencyDropdown(changesData);
                    renderAgencyTable();
                } else {
                    container.innerHTML = '<p style="color:#6b7280;">Occupational data not available.</p>';
                }
            }
        }).catch(function (err) {
            console.warn('Could not load occupations data:', err);
            if (container) container.innerHTML = '<p style="color:#6b7280;">Occupational data not available.</p>';
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

// Rebuilt 2026-10-04 to give this file a new cache key after a stale edge copy.
