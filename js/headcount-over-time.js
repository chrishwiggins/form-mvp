/**
 * Headcount over time (DATA.68 step 4), Workforce page.
 *
 * One Chart.js line: an agency's total employees at every OPM snapshot, or one
 * of its subagencies. Data: data/headcount_monthly.json, built by
 * [internal script, not in this copy] from OPM's employment snapshots
 * (quarterly before July 2011, monthly after).
 *
 * Choices made here:
 *   - The agency set is the 24 CFO Act agencies (window.CFO_ACT from
 *     js/shared/cfo-act.js, batch B2a of [internal note, not in this copy]), listed in
 *     statutory order (CFO_ACT.order). Defense is FedScope DD, into which
 *     [internal script, not in this copy] already folds Army, Navy and Air
 *     Force, matching the canonical file's fedscope_components. Any of the 24
 *     absent from the data is named by the coverage note
 *     (js/components/coverage-note.js), never silently dropped. Without
 *     CFO_ACT on the page the dropdown is empty (the old 15-agency
 *     window.TRACKED_AGENCY_ORDER fallback was removed in batch B2b).
 *   - Default line is the SUM of those agencies; a governmentwide total would
 *     mix in 120+ agencies the page never mentions.
 *   - null means "no data that month" and is never plotted as 0. A summed month
 *     with any null component is itself null, so the sum never dips because an
 *     agency is missing from one snapshot.
 *   - The x axis is linear in time (year + month/12), not a category axis, so
 *     the quarterly stretch before 2011 is spaced honestly against the monthly
 *     stretch after it. Chart.js has no date adapter loaded on this page.
 *   - Months OPM itself calls incomplete (data/headcount_monthly.json
 *     incomplete_months, copied by the builder from the hand-kept
 *     [internal data file, not in this copy]) get a hollow orange dot and one
 *     sentence in the source line, on the sum of all agencies and on any
 *     agency the entry names (with its subagencies).
 *
 * Classic script (no build step, no inline handlers: CSP). Pure helpers are
 * exposed on window.HeadcountOverTime for the unit tests.
 */
(function (root) {
    'use strict';

    var ALL = '__ALL__';
    var MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
        'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    /** "2011-07" -> 2011.5 (decimal year for a linear time axis). */
    function monthToX(m) {
        var parts = String(m).split('-');
        return Number(parts[0]) + (Number(parts[1]) - 1) / 12;
    }

    /** "2011-07" -> "Jul 2011". */
    function formatMonth(m) {
        var parts = String(m).split('-');
        return MONTH_ABBR[Number(parts[1]) - 1] + ' ' + parts[0];
    }

    /** Element-wise sum; a month is null if any input is null or missing. */
    function sumSeries(seriesList, length) {
        var out = [];
        for (var i = 0; i < length; i++) {
            var total = 0;
            var ok = seriesList.length > 0;
            for (var j = 0; j < seriesList.length; j++) {
                var v = seriesList[j] ? seriesList[j][i] : null;
                if (v === null || v === undefined) { ok = false; break; }
                total += v;
            }
            out.push(ok ? total : null);
        }
        return out;
    }

    /** Last non-null value of a series, or null. */
    function lastValue(series) {
        for (var i = series.length - 1; i >= 0; i--) {
            if (series[i] !== null && series[i] !== undefined) return series[i];
        }
        return null;
    }

    /**
     * Resolve the selected line.
     * @param data   parsed headcount_monthly.json
     * @param agency agency code, or ALL for the tracked-agency sum
     * @param sub    subagency code, or null/'' for the agency total
     * @param tracked array of tracked agency codes
     * @param titleCase display-name function
     * @param groupNoun  words after the count in the sum's label
     *                   (default 'tracked agencies')
     * @returns {{label: string, values: Array<number|null>}}
     */
    function selectSeries(data, agency, sub, tracked, titleCase, groupNoun) {
        var n = data.months.length;
        if (!agency || agency === ALL) {
            var codes = tracked.filter(function (c) { return data.agencies[c]; });
            return {
                label: 'All ' + codes.length + ' ' + (groupNoun || 'tracked agencies'),
                values: sumSeries(codes.map(function (c) { return data.agencies[c].total; }), n)
            };
        }
        var a = data.agencies[agency];
        if (!a) return { label: '', values: new Array(n).fill(null) };
        if (sub && a.subagencies && a.subagencies[sub]) {
            return {
                label: titleCase(a.subagencies[sub].name) + ' (' + titleCase(a.name) + ')',
                values: a.subagencies[sub].series.slice()
            };
        }
        return { label: titleCase(a.name), values: a.total.slice() };
    }

    /**
     * [{x, y}] points; null y stays null so Chart.js draws a gap. A month in
     * the optional incompleteMonths list carries incomplete: true.
     */
    function toPoints(months, values, incompleteMonths) {
        var bad = incompleteMonths || [];
        return months.map(function (m, i) {
            var v = values[i];
            var p = { x: monthToX(m), y: (v === null || v === undefined) ? null : v, month: m };
            if (bad.indexOf(m) !== -1) p.incomplete = true;
            return p;
        });
    }

    /**
     * Incomplete-month entries that touch the selected line: every entry for
     * the sum (when one of its agencies is in the sum), else the entries that
     * name the selected agency.
     */
    function incompleteFor(data, agency, tracked) {
        var list = (data && data.incomplete_months) || [];
        return list.filter(function (e) {
            var codes = e.agencies || [];
            if (!agency || agency === ALL) {
                return codes.some(function (c) { return (tracked || []).indexOf(c) !== -1; });
            }
            return codes.indexOf(agency) !== -1;
        });
    }

    /**
     * Dropdown options for a {code: {name, total|series}} map, largest latest
     * value first; entries with no data at all are dropped.
     */
    function rankedOptions(map, key, titleCase) {
        return Object.keys(map || {}).map(function (code) {
            return { code: code, name: titleCase(map[code].name), last: lastValue(map[code][key] || []) };
        }).filter(function (o) { return o.last !== null; })
            .sort(function (p, q) { return q.last - p.last || (p.name < q.name ? -1 : 1); });
    }

    /**
     * FedScope codes of the CFO Act agencies, in CFO_ACT.order (statutory).
     * Defense is its canonical fedscope code (DD); headcount_monthly.json
     * already folds AR, NV and AF into DD.
     */
    function cfoFedscopeCodes(cfo) {
        if (!cfo || !cfo.order || !cfo.byKey) return [];
        return cfo.order.map(function (k) { return cfo.byKey[k].fedscope; });
    }

    /**
     * Agency dropdown options: the tracked codes present in the data, in the
     * given order (statutory for the CFO Act list), each with its data name.
     */
    function orderedOptions(agencies, codes, titleCase) {
        return codes.filter(function (c) { return agencies[c]; }).map(function (c) {
            return { code: c, name: titleCase(agencies[c].name), last: lastValue(agencies[c].total || []) };
        });
    }

    /**
     * USAID (FedScope AM) was folded into State during 2025 (plan open
     * question 5; default: keep it as one of the 24, with a note). The note's
     * numbers come from the data: January 2025 and the latest month.
     */
    function usaidNote(data) {
        var a = data && data.agencies && data.agencies.AM;
        if (!a) return '';
        var i = data.months.indexOf('2025-01');
        var from = i === -1 ? null : a.total[i];
        var to = lastValue(a.total);
        if (from === null || from === undefined || to === null) return '';
        return ' USAID was folded into the State Department during 2025; its headcount here falls from '
            + from.toLocaleString('en-US') + ' in Jan 2025 to ' + to.toLocaleString('en-US') + ' in '
            + formatMonth(data.months[data.months.length - 1]) + '.';
    }

    /** Plain-words source line under the chart; notes are appended as given. */
    function sourceLine(months, notes) {
        if (!months || !months.length) return '';
        var first = formatMonth(months[0]);
        var last = formatMonth(months[months.length - 1]);
        var line = 'Source: OPM federal workforce data, monthly snapshots (quarterly before July 2011), '
            + first + ' to ' + last + '. Breaks in the line are months with no data for that organization.';
        // Deferred Resignation Program takers stayed on the rolls, on paid leave,
        // until they separated (most on September 30, 2025), so their departures
        // show up as one large drop in October 2025 rather than when they accepted.
        // All agencies together fall 92,685 from Sep 2025 to Oct 2025 in
        // data/headcount_monthly.json (checked 2026-10-01).
        if (months.indexOf('2025-10') !== -1) {
            line += ' People who took the Deferred Resignation Program offer stayed on the rolls,'
                + ' on paid leave, until they separated, most on September 30, 2025, so their departures'
                + ' appear as one large drop in October 2025.';
        }
        (notes || []).forEach(function (n) { line += ' ' + n; });
        return line;
    }

    var api = {
        ALL: ALL, monthToX: monthToX, formatMonth: formatMonth, sumSeries: sumSeries,
        lastValue: lastValue, selectSeries: selectSeries, toPoints: toPoints,
        rankedOptions: rankedOptions, sourceLine: sourceLine, incompleteFor: incompleteFor,
        cfoFedscopeCodes: cfoFedscopeCodes, orderedOptions: orderedOptions, usaidNote: usaidNote
    };
    root.HeadcountOverTime = api;

    if (typeof document === 'undefined' || !document.getElementById) return;

    // ---- page wiring -------------------------------------------------------
    var chart = null;
    var data = null;

    function titleCase(s) {
        return typeof root.flowTitleCase === 'function' ? root.flowTitleCase(s) : String(s);
    }

    var CFO = root.CFO_ACT && root.CFO_ACT.order ? root.CFO_ACT : null;
    var GROUP_NOUN = CFO ? 'CFO Act agencies' : 'tracked agencies';

    function trackedCodes() {
        return CFO ? cfoFedscopeCodes(CFO) : [];
    }

    function fillAgencySelect(sel) {
        var opts = orderedOptions(data.agencies, trackedCodes(), titleCase)
            .filter(function (o) { return o.last !== null; });
        var html = '<option value="' + ALL + '">All ' + opts.length + ' ' + GROUP_NOUN + ' (sum)</option>';
        opts.forEach(function (o) {
            html += '<option value="' + o.code + '">' + escapeHtml(o.name) + '</option>';
        });
        sel.innerHTML = html;
        var noteEl = document.getElementById('headcount-over-time-coverage');
        if (noteEl && CFO && CFO.coverageNote) {
            CFO.coverageNote(noteEl, opts.map(function (o) { return o.code; }), { source: 'the OPM headcount data' });
        }
    }

    function fillSubSelect(sel, agency) {
        var a = agency !== ALL ? data.agencies[agency] : null;
        if (!a) {
            sel.innerHTML = '<option value="">(pick an agency first)</option>';
            sel.disabled = true;
            return;
        }
        var html = '<option value="">All of ' + escapeHtml(titleCase(a.name)) + '</option>';
        rankedOptions(a.subagencies, 'series', titleCase).forEach(function (o) {
            html += '<option value="' + o.code + '">' + escapeHtml(o.name) + '</option>';
        });
        sel.innerHTML = html;
        sel.disabled = false;
    }

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function render(agency, sub) {
        var picked = selectSeries(data, agency, sub, trackedCodes(), titleCase, GROUP_NOUN);
        var bad = incompleteFor(data, agency, trackedCodes()).map(function (e) { return e.month; });
        var points = toPoints(data.months, picked.values, bad);
        var canvas = document.getElementById('headcount-over-time-chart');
        if (!canvas || typeof Chart === 'undefined') return;
        var fmt = root.formatAxisThousands || function (v) { return v; };
        var xMin = monthToX(data.months[0]);
        var xMax = monthToX(data.months[data.months.length - 1]);

        if (chart) {
            chart.data.datasets[0].data = points;
            chart.data.datasets[0].label = picked.label;
            chart.update();
            return;
        }
        chart = new Chart(canvas, {
            type: 'line',
            data: {
                datasets: [{
                    label: picked.label,
                    data: points,
                    borderColor: '#2e5a87',
                    backgroundColor: '#2e5a87',
                    borderWidth: 2,
                    // Incomplete months: hollow orange dot (read per point, so it
                    // follows the selection through chart.update()).
                    pointRadius: function (c) { return c.raw && c.raw.incomplete ? 5 : 0; },
                    pointHoverRadius: function (c) { return c.raw && c.raw.incomplete ? 6 : 4; },
                    pointBorderWidth: function (c) { return c.raw && c.raw.incomplete ? 2 : 1; },
                    pointBorderColor: function (c) { return c.raw && c.raw.incomplete ? '#b45309' : '#2e5a87'; },
                    pointBackgroundColor: function (c) { return c.raw && c.raw.incomplete ? '#ffffff' : '#2e5a87'; },
                    spanGaps: false,
                    // September 2026 sits a few pixels from the right edge; let
                    // its dot draw past the plot area instead of being cut in half.
                    clip: 8,
                    tension: 0
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                parsing: false,
                // Room for the incomplete-month dot near the right edge of the canvas.
                layout: { padding: { right: 10 } },
                interaction: { mode: 'nearest', axis: 'x', intersect: false },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            title: function (items) { return items.length ? formatMonth(items[0].raw.month) : ''; },
                            label: function (ctx) {
                                return ctx.dataset.label + ': ' + ctx.parsed.y.toLocaleString() + ' employees'
                                    + (ctx.raw && ctx.raw.incomplete ? ' (incomplete month, see note below)' : '');
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        type: 'linear',
                        min: Math.floor(xMin),
                        max: xMax,
                        title: { display: true, text: 'Snapshot date', font: { size: 11 } },
                        ticks: {
                            stepSize: 1,
                            // Without this Chart.js adds a tick at the non-integer max
                            // (e.g. 2026.5 for July 2026), labels it blank, and drops the
                            // 2026 label beside it, so the axis read as ending in 2025.
                            includeBounds: false,
                            callback: function (v) { return Number.isInteger(v) ? String(v) : ''; }
                        }
                    },
                    y: {
                        beginAtZero: false,
                        title: { display: true, text: 'Employees', font: { size: 11 } },
                        ticks: { callback: function (v) { return fmt(v); } }
                    }
                }
            }
        });
    }

    function showHeading(agency, sub) {
        var el = document.getElementById('headcount-over-time-selection');
        if (!el) return;
        el.textContent = selectSeries(data, agency, sub, trackedCodes(), titleCase, GROUP_NOUN).label;
    }

    function showSource(agency) {
        var src = document.getElementById('headcount-over-time-source');
        if (!src) return;
        var notes = incompleteFor(data, agency, trackedCodes()).map(function (e) { return e.note; });
        src.textContent = sourceLine(data.months, notes) + (agency === 'AM' ? usaidNote(data) : '');
    }

    async function init() {
        var section = document.getElementById('headcount-over-time-section');
        var agencySel = document.getElementById('headcount-over-time-agency');
        var subSel = document.getElementById('headcount-over-time-subagency');
        if (!section || !agencySel || !subSel) return;
        try {
            var resp = await fetch('data/headcount_monthly.json');
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            data = await resp.json();
        } catch (e) {
            section.style.display = 'none';
            console.error('headcount-over-time: could not load data', e);
            return;
        }
        fillAgencySelect(agencySel);
        fillSubSelect(subSel, ALL);

        function update() {
            showHeading(agencySel.value, subSel.value);
            showSource(agencySel.value);
            render(agencySel.value, subSel.value);
        }
        agencySel.addEventListener('change', function () {
            fillSubSelect(subSel, agencySel.value);
            update();
        });
        subSel.addEventListener('change', update);
        update();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(typeof window !== 'undefined' ? window : globalThis);

// Rebuilt 2026-10-04 to give this file a new cache key after a stale edge copy.
