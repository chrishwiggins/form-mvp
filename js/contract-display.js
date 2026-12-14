/**
 * Contract Spending Display (loaded by spending.html and federal-analysis.html)
 * Renders PSC category breakdown, top contractors, and subagency spending
 * for a selected agency. Supports FY2025 snapshot and FY2024 vs FY2025 comparison.
 * Data from USASpending.gov API.
 *
 * 738 lines, IIFE-wrapped (no module-level globals leak into window).
 * The CSP-compliant data-action event handler pattern lives in
 * sortContractorsTable() (line ~447); copy this pattern when adding
 * new clickable elements to any page (no inline onclick allowed).
 *
 * NAVIGATION:
 *   FORMATTING HELPERS ........ line 47    (formatAmount, truncate, cleanCategoryName)
 *   ENTRY (init) .............. line 82
 *   AGENCY RENDER + CHARTS .... line 155   (categories, subagencies)
 *   CONTRACTORS TABLE ......... line 321   (FY25 snapshot)
 *   COMPARISON HELPERS ........ line 422   (FY24 vs FY25 enrichment)
 *   SORT HANDLER .............. line 480   (canonical CSP-safe pattern)
 *   CHANGE-VIEW CHARTS ........ line 566
 *   CHANGE-VIEW TABLE ......... line 725
 *   UTILITIES ................. line 772
 */

(function () {
    'use strict';

    // The agency set is the 24 CFO Act agencies (batch B5 of
    // [internal note, not in this copy]): ids in statutory order, short names and colours
    // all come from window.CFO_ACT (js/shared/cfo-act.js, generated from
    // data/cfo_act_agencies.json). Filled by loadAgencySet() at init, not at
    // script load, because federal-analysis.html loads cfo-act.js after this
    // file. The dropdown still lists only agencies present in
    // usaspending_contracts.json, so a gap in the data drops an option rather
    // than offering an empty view. (History: 9 agencies until ticket 4.4.3,
    // 15 until B5. USAID's summaries were empty until B5 because the fetchers
    // sent a name USASpending does not use.)
    var AGENCY_IDS = [];
    var AGENCY_NAMES = {};
    var AGENCY_COLORS = {};

    function loadAgencySet() {
        var C = window.CFO_ACT;
        if (!C || !C.order) {
            console.error('contract-display.js: window.CFO_ACT missing; load js/shared/cfo-act.js');
            return;
        }
        AGENCY_IDS = C.order.slice();
        C.order.forEach(function (k) {
            AGENCY_NAMES[k] = C.byKey[k].short;
            AGENCY_COLORS[k] = C.byKey[k].color;
        });
    }

    // Agencies with a parent-UEI rollup file (data/contractors/<key>_contractors_
    // fy202[45]_dedup2.json), listed in data/contractors/rollup_index.json by
    // [internal script, not in this copy]. The full Top Contractors table
    // exists only for these; any other agency shows its top 10 contractors from
    // usaspending_contracts.json, and the coverage note names it (PI rule of
    // 2026-09-30: a note wherever one of the 24 is missing). null until loaded.
    var rollupKeys = null;

    // REL.jnsB.2: make clicking a horizontal bar's y-axis LABEL filter exactly
    // like clicking the bar. Chart.js's options.onClick only fires for clicks
    // inside the plot area (chartArea); a click on the tick label sits in the
    // left gutter (x < chartArea.left) and never reaches onClick at all, so the
    // "Click a category to filter" copy did nothing when users clicked the name.
    // Fix: attach a native 'click' listener to the whole canvas (which covers the
    // gutter) and map the click's Y to a row via a y-axis hit-test (intersect:
    // false spans the full width, so it resolves bar, label, and whitespace clicks
    // in that row alike). wireRowLabelClick(chart, onRow) installs it; onRow gets
    // the row index. Returns null-safely if the chart/canvas is gone.
    function wireRowLabelClick(chart, onRow) {
        if (!chart || !chart.canvas || typeof chart.getElementsAtEventForMode !== 'function') return;
        var canvas = chart.canvas;
        canvas.style.cursor = 'pointer';
        canvas.addEventListener('click', function (evt) {
            // A destroyed chart's listener stays on the canvas (each re-render
            // installs a fresh one); its hit-test would throw on chart.canvas
            // being null. Stale listeners just no-op (SME.1 cleanup, 2026-08-27).
            if (!chart.canvas) return;
            // Ignore clicks below the plotted rows (x-axis ticks, padding). The
            // y hit-test already bounds vertically; this guards the bottom margin.
            var hits = chart.getElementsAtEventForMode(evt, 'y', { intersect: false }, false);
            if (hits && hits.length) onRow(hits[0].index);
        });
    }

    // PM.21 (2026-07-22): the set of parent UEIs that have a built
    // /contractors/<UEI>.html family-tree page. The page URL keys on the parent
    // UEI (the canonical id across the DAG, crosswalks, and USASpending), not a
    // text slug, so the dagger links straight to /contractors/<c.uei>.html. This
    // set only gates against dead links (link only when a page exists). It is
    // loaded from [internal data file, not in this copy], which scripts/
    // build_parent_pages.py regenerates for every visible-dagger parent, so the
    // set is DAG-driven, not hardcoded. Empty until the manifest loads, which
    // just means the dagger stays a tooltip for a beat (progressive enhancement).
    var PARENT_PAGES = new Set();
    // PARENT_COUNTS: uei -> {child_count, rolled_up_in_form} from the manifest,
    // so the pill shows the SAME number the family-tree page leads with
    // (child_count, e.g. 207) instead of the per-agency masks_children (e.g. 2),
    // which read as a bug when the two disagreed.
    var PARENT_COUNTS = {};

    // Data notes on parent rows ([internal note, not in this copy] step 5):
    // uei -> {notes: [note ids], also: [{value, sources: [{source, fiscal_years}]}]}
    // from [internal data file, not in this copy] ([internal script, not in this copy]). Loaded
    // only for roles that can open /sources.html ([internal file, not in this copy];
    // PM and dev until the PIs approve, and the worker refuses the file to
    // anyone else). Empty until it loads, like PARENT_PAGES above.
    var NAME_NOTES = {};

    function fyList(fys) {
        return (fys || []).map(function (y) { return 'FY' + y; }).join(' and ');
    }

    // "Also recorded as: WICO LIMITED (award records, FY2024 and FY2025)"
    // plus one marker per data note that explains this parent UEI.
    function dataNoteMarkup(c) {
        var uei = c && typeof c === 'object' ? c.uei : null;
        var entry = uei ? NAME_NOTES[uei] : null;
        if (!entry) return '';
        var html = '';
        (entry.notes || []).forEach(function (id, i) {
            var label = (entry.labels && entry.labels[i]) || 'data note';
            html += ' <a class="data-note-marker" data-note="' + escapeHtml(id) + '" href="/sources.html#'
                + encodeURIComponent(id) + '">' + escapeHtml(label) + '</a>';
        });
        if (entry.also && entry.also.length) {
            var parts = entry.also.map(function (a) {
                var src = a.sources.map(function (s) {
                    var fy = fyList(s.fiscal_years);
                    return s.source + (fy ? ', ' + fy : '');
                }).join('; ');
                return a.value + ' (' + src + ')';
            });
            html += '<span class="data-note-also">Also recorded as: ' + escapeHtml(parts.join('; ')) + '</span>';
        }
        return html;
    }

    var contractsData = null;
    var subagencyData = null;
    var changesData = null;
    // REL.tgD.2: set while the Contract Value Changes table shows the
    // October to June files for this agency; null means whole-year files.
    var contractorPeriod = null;
    var categoryChart = null;
    var subagencyChart = null;
    var currentView = 'fy2025';
    var currentAgency = null;

    // Ticket 4.4.5: faceted contractor data (top contractors per subagency and
    // per PSC category), lazy-loaded on first facet click. facetFilter tracks
    // the active {dim, name} filter for the current agency, or null.
    var facetedData = null;
    var facetedLoading = null;
    var facetFilter = null;
    // SME.1 (2026-08-27): which coding the category chart shows. PSC and NAICS
    // are independent (a contract's PSC does not determine its NAICS), so this
    // is a view toggle, never a drill-down.
    var categoryDim = 'psc';

    function loadFaceted() {
        if (facetedData) return Promise.resolve(facetedData);
        if (facetedLoading) return facetedLoading;
        facetedLoading = fetch('data/contractors_faceted.json')
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) { facetedData = d; return d; })
            .catch(function () { return null; });
        return facetedLoading;
    }

    // Tickets 4.5 / 4.5.2: contractor -> USASpending recipient profile links,
    // keyed on UEI (the Unique Entity Identifier), never on name/regex.
    // USASpending returns `uei` natively on every spending_by_category row, so
    // contractor records carry it. The profile URL is keyed on USASpending's
    // recipient_id hash rather than the UEI (GET /api/v2/recipient/<uei>/ is a
    // 400), so recipientByUei maps UEI -> {id, name} for the link target.
    // A contractor with no UEI falls back to a UEI-less keyword search.
    var recipientByUei = null;
    var recipientLoading = null;
    // VIZ.23 (2026-10-24): UEI -> recipient id for every contractor whose
    // funding timeline is cached ([internal script, not in this copy]). Loaded
    // with the recipient map so the one repaint after it covers both.
    var timelineByUei = {};

    function loadRecipients() {
        if (recipientByUei) return Promise.resolve(recipientByUei);
        if (recipientLoading) return recipientLoading;
        var timelines = null;
        recipientLoading = fetch('data/contractor_recipients.json')
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) { recipientByUei = (d && d.by_uei) || {}; return timelines; })
            .then(function () { return recipientByUei; })
            .catch(function () { recipientByUei = {}; return recipientByUei; });
        return recipientLoading;
    }

    // Resolve a contractor to its USASpending destination. One algorithm for
    // every surface (table links, scatter dots): profile when the UEI
    // resolves to a recipient id, exact-UEI keyword search when we hold the
    // key but no id, honest name search otherwise.
    function contractorHref(c) {
        var name = (c && typeof c === 'object') ? c.name : c;
        var uei = (c && typeof c === 'object') ? c.uei : null;
        var rec = uei && recipientByUei ? recipientByUei[uei] : null;
        var href, title;
        // TDY.9 / PM.21 (2026-07-22): when this contractor is a parent with a
        // built FORM family-tree page, the NAME links to OUR page (the hub that
        // explains the rollup and links out to USASpending per node), not
        // straight to the external site. Same-tab, internal=true so contractorLink
        // does not open it in a new window. Only fires for UEIs in the manifest,
        // so contractors without a page keep the USASpending behavior below.
        if (uei && PARENT_PAGES.has(uei)) {
            return {
                href: '/contractors/' + encodeURIComponent(uei) + '.html',
                title: 'FORM family tree: the registrations rolled up under ' + (name || 'this parent'),
                uei: uei,
                internal: true
            };
        }
        // VIZ.23: a contractor with a cached funding timeline links to OUR
        // timeline page, which links on to USASpending in its "More on" row.
        if (rec && rec.id) {
            href = 'https://www.usaspending.gov/recipient/' + encodeURIComponent(rec.id) + '/latest';
            title = 'USASpending profile (UEI ' + uei + ')';
        } else if (uei) {
            href = 'https://www.usaspending.gov/keyword_search/' + encodeURIComponent(uei);
            title = 'Search USASpending by UEI ' + uei;
        } else {
            // TDY.82 (design review 2026-09-06): with no UEI there is no keyed
            // lookup and no canonical page, so the honest affordance is a web
            // search rather than a guessed homepage or a USASpending name match.
            // The agency rides along in the query because bare names collide
            // ([internal note, not in this copy]). The UEI-keyed branches
            // above stay on USASpending: those ARE keyed lookups, not guesses.
            var agId = (c && typeof c === 'object' && c.agency) || currentAgency || '';
            var ag = contractsData && contractsData.agencies && contractsData.agencies[agId];
            var agName = (ag && ag.agency_name) || agId;
            var q = ('"' + (name || '') + '" ' + agName + ' federal contractor').replace(/\s+/g, ' ').trim();
            href = 'https://duckduckgo.com/?q=' + encodeURIComponent(q);
            title = 'Web search for this contractor (no UEI on record)';
        }
        return { href: href, title: title, uei: uei };
    }

    // Return an <a> wrapping the contractor name. `c` may be a contractor object
    // (preferred: carries .uei) or a bare name string for legacy call sites.
    function contractorLink(c) {
        var name = (c && typeof c === 'object') ? c.name : c;
        var safe = escapeHtml(name || 'Unknown');
        var dest = contractorHref(c);
        // Class marks whether we hold the entity key, so annotateUeiMode()
        // can asterisk whichever kind is in the minority per table.
        var linkClass = dest.uei ? 'uei-linked' : 'uei-unlinked';
        // Internal FORM pages open in the same tab; external USASpending links
        // open in a new tab (target=_blank) as before.
        var tgt = dest.internal ? '' : ' target="_blank" rel="noopener noreferrer"';
        var html = '<a href="' + dest.href + '" class="' + linkClass + '"' + tgt + ' title="' + escapeHtml(dest.title)
            + '" style="color:#2563eb; text-decoration:none;">' + safe + '</a>';
        // Tech lead (2026-07-22): a government parent-UEI rollup collapses many child
        // UEIs into one line, masking a corporate family tree. Give it a VISIBLE
        // CUE so the reader can tell at a glance which names lead to a FORM
        // family-tree page vs. straight to USASpending (before this the only
        // difference was the link target, invisible without hovering).
        var mc = (c && typeof c === 'object') ? (c.masks_children || 0) : 0;
        var hasPage = c && c.uei && PARENT_PAGES.has(c.uei);
        if (hasPage) {
            // Has a FORM family-tree page: pill shows the tree's registration
            // count (the same headline number the page leads with), NOT the
            // per-agency masks_children, so the pill and the page agree. Falls
            // back to masks_children if the manifest count is missing.
            var cnt = (PARENT_COUNTS[c.uei] && PARENT_COUNTS[c.uei].child_count) || mc || 0;
            var t = 'Government parent: ' + cnt
                + ' registered entities across USASpending. Click for the family tree and which FORM rolled up.';
            html += ' <a class="masks-children-flag rollup-pill" href="/contractors/' + encodeURIComponent(c.uei) + '.html"'
                + ' title="' + escapeHtml(t)
                + '" aria-label="' + escapeHtml(t)
                + '" style="display:inline-block; font-size:11px; font-weight:600; color:#6d28d9; background:#ede9fe;'
                + ' border-radius:999px; padding:1px 7px; margin-left:6px; text-decoration:none; white-space:nowrap; vertical-align:middle;">'
                + cnt + ' entities &rarr;</a>';
        } else if (mc > 1) {
            // Consolidated by the government award edges but no family-tree page:
            // a muted dagger so the reader still knows the row is a rollup,
            // without a dead link.
            var td = 'Government parent rollup: consolidates ' + mc
                + ' child entities (SAM.gov ultimate-parent UEI). Spending is the sum across the family.';
            html += '<span class="masks-children-flag" title="' + escapeHtml(td)
                + '" aria-label="' + escapeHtml(td)
                + '" style="color:#7c3aed; font-weight:700; margin-left:2px; cursor:help;">&dagger;</span>';
        }
        return html + dataNoteMarkup(c);
    }

    // FY24-vs-FY25 scatter (tech lead, 2026-07-20). One point per contractor,
    // log-log so the four-orders-of-magnitude spread stays readable, with
    // the y=x diagonal as the no-change reference: above = grew, below =
    // shrank. Reworked same day: the scatter is now INDEPENDENT of the
    // table's agency selection. It draws from the precomputed
    // data/contractor_scatter.json (all agencies, paired by UEI else exact
    // name; scripts/build_contractor_scatter.py) and offers a per-agency
    // checkbox row ("15 binary toggles"). This also dissolves the
    // title-updates-but-plot-lags bug: the old version fed off the
    // progressive table's race-prone year merge.
    var fyScatterChart = null;
    var scatterData = null;
    var scatterEnabled = {};

    async function initFyScatter() {
        var outer = document.getElementById('fy-scatter-outer');
        if (!outer || typeof Chart === 'undefined') return;
        try {
            var r = await fetch('data/contractor_scatter.json');
            if (!r.ok) return;
            scatterData = await r.json();
        } catch (e) { return; }
        var keys = Object.keys(scatterData.agencies || {});
        if (!keys.length) return;
        keys.forEach(function (k) { scatterEnabled[k] = true; });

        outer.innerHTML =
            '<div style="margin-top: 24px; background: white; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px;">' +
            '<h4 style="font-size: 14px; font-weight: 600; color: #1f2937; margin-bottom: 12px;">FY2024 vs FY2025 new contract value, one point per contractor</h4>' +
            '<p id="fy-scatter-coverage" hidden style="font-size: 12px; color: #92400e; margin: -4px 0 10px;"></p>' +
            '<div style="height: 460px;"><canvas id="fy-scatter-chart"></canvas></div>' +
            // Tech lead 2026-07-22: Select all / Deselect all so you do not have to
            // click 15 agency toggles one at a time.
            '<div id="fy-scatter-bulk" style="display: flex; gap: 8px; margin-top: 12px;">' +
            '<button type="button" id="fy-scatter-all" style="font-size: 12px; color: #374151; background: #f3f4f6; border: 1px solid #d1d5db; border-radius: 4px; padding: 4px 10px; cursor: pointer;">Select all</button>' +
            '<button type="button" id="fy-scatter-none" style="font-size: 12px; color: #374151; background: #f3f4f6; border: 1px solid #d1d5db; border-radius: 4px; padding: 4px 10px; cursor: pointer;">Deselect all</button>' +
            '</div>' +
            '<div id="fy-scatter-toggles" style="display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 12px;" role="group" aria-label="Toggle agencies on the scatter"></div>' +
            '<p id="fy-scatter-note" style="font-size: 12px; color: var(--text-muted); margin-top: 10px; line-height: 1.5;"></p>' +
            '</div>';

        // The scatter is built from the parent-UEI rollups, so it lacks the
        // same agencies the full Top Contractors table does (batch B6 adds them).
        if (window.CFO_ACT && window.CFO_ACT.coverageNote) {
            window.CFO_ACT.coverageNote(document.getElementById('fy-scatter-coverage'), keys, { source: 'this chart' });
        }

        var tog = document.getElementById('fy-scatter-toggles');
        var checkboxes = [];
        keys.forEach(function (k) {
            var a = scatterData.agencies[k];
            var lab = document.createElement('label');
            lab.style.cssText = 'font-size: 12px; color: #374151; display: inline-flex; align-items: center; gap: 4px; cursor: pointer;';
            var cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = true;
            cb.value = k;
            cb.addEventListener('change', function () {
                scatterEnabled[k] = cb.checked;
                drawFyScatter();
            });
            lab.appendChild(cb);
            lab.appendChild(document.createTextNode(a.name + ' (' + a.points.length.toLocaleString() + ')'));
            tog.appendChild(lab);
            checkboxes.push(cb);
        });

        // Bulk set every agency on or off in one click, syncing the checkboxes,
        // the scatterEnabled state, and a single redraw.
        function setAll(on) {
            keys.forEach(function (k) { scatterEnabled[k] = on; });
            checkboxes.forEach(function (cb) { cb.checked = on; });
            drawFyScatter();
        }
        document.getElementById('fy-scatter-all').addEventListener('click', function () { setAll(true); });
        document.getElementById('fy-scatter-none').addEventListener('click', function () { setAll(false); });

        drawFyScatter();
    }

    function drawFyScatter() {
        var canvas = document.getElementById('fy-scatter-chart');
        if (!canvas || !scatterData) return;

        var grew = [], shrank = [];
        var lo = Infinity, hi = 0;
        Object.keys(scatterData.agencies).forEach(function (k) {
            if (!scatterEnabled[k]) return;
            var a = scatterData.agencies[k];
            a.points.forEach(function (p) {
                var pt = { x: p[0], y: p[1], name: p[2], uei: p[3], agency: a.name };
                (pt.y >= pt.x ? grew : shrank).push(pt);
                if (pt.x < lo) lo = pt.x;
                if (pt.y < lo) lo = pt.y;
                if (pt.x > hi) hi = pt.x;
                if (pt.y > hi) hi = pt.y;
            });
        });

        function fmtUsd(v) {
            if (v >= 1e9) return '$' + (v / 1e9).toFixed(v >= 1e10 ? 0 : 1) + 'B';
            if (v >= 1e6) return '$' + (v / 1e6).toFixed(0) + 'M';
            if (v >= 1e3) return '$' + (v / 1e3).toFixed(0) + 'K';
            return '$' + v.toFixed(0);
        }

        if (fyScatterChart) { fyScatterChart.destroy(); fyScatterChart = null; }
        if (!grew.length && !shrank.length) {
            var note0 = document.getElementById('fy-scatter-note');
            if (note0) note0.textContent = 'No agencies selected.';
            return;
        }

        fyScatterChart = new Chart(canvas, {
            type: 'scatter',
            data: {
                datasets: [
                    {
                        label: 'FY25 at or above FY24 (' + grew.length.toLocaleString() + ')',
                        data: grew,
                        backgroundColor: 'rgba(5, 150, 105, 0.4)',
                        pointRadius: 2.5
                    },
                    {
                        label: 'FY25 below FY24 (' + shrank.length.toLocaleString() + ')',
                        data: shrank,
                        backgroundColor: 'rgba(220, 38, 38, 0.4)',
                        pointRadius: 2.5
                    },
                    {
                        label: 'No change (y = x)',
                        type: 'line',
                        data: [{ x: lo, y: lo }, { x: hi, y: hi }],
                        borderColor: '#9ca3af',
                        borderDash: [6, 4],
                        borderWidth: 1,
                        pointRadius: 0,
                        fill: false
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                // TDY.78: hovering anywhere selects the nearest point, so the
                // plot has no dead zones between markers.
                interaction: { mode: 'nearest', intersect: false, axis: 'xy' },
                onClick: function (evt, elements) {
                    // Hover is deliberately generous (see interaction above), but a
                    // click opens a new tab, so it must land ON a marker: re-test with
                    // intersect true rather than trusting the nearest-point elements.
                    var hit = fyScatterChart.getElementsAtEventForMode(evt, 'nearest', { intersect: true }, false);
                    if (!hit || !hit.length) return;
                    var el = hit[0];
                    var p = fyScatterChart.data.datasets[el.datasetIndex].data[el.index];
                    if (!p || p.name === undefined) return;
                    var w = window.open(contractorHref(p).href, '_blank');
                    if (w) w.opener = null;
                },
                onHover: function (evt, elements) {
                    evt.native.target.style.cursor = (elements && elements.length) ? 'pointer' : 'default';
                },
                plugins: {
                    legend: { position: 'bottom', labels: { font: { size: 10 }, boxWidth: 12 } },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                var p = ctx.raw;
                                if (p.name === undefined) return null;
                                return p.name + ' (' + p.agency + '): ' + fmtUsd(p.x) + ' (FY24) to ' + fmtUsd(p.y) + ' (FY25)';
                            },
                            footer: function (items) {
                                return (items && items.length && items[0].raw.name !== undefined)
                                    ? 'Click to open on USASpending' : '';
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        type: 'logarithmic',
                        title: { display: true, text: 'FY2024 new contract value (log scale)', font: { size: 11 } },
                        ticks: { font: { size: 10 }, callback: function (v) { return fmtUsd(v); }, maxTicksLimit: 9 }
                    },
                    y: {
                        type: 'logarithmic',
                        title: { display: true, text: 'FY2025 new contract value (log scale)', font: { size: 11 } },
                        ticks: { font: { size: 10 }, callback: function (v) { return fmtUsd(v); }, maxTicksLimit: 9 }
                    }
                }
            }
        });

        var note = document.getElementById('fy-scatter-note');
        if (note) {
            note.textContent = 'Source: USAspending.gov. Top ' + scatterData.top_n.toLocaleString()
                + ' contractor pairs per agency with positive contract value in both years, '
                + 'joined by UEI (exact name where a UEI is missing). Points above the '
                + 'dashed diagonal grew; below it shrank. Contractors present in only '
                + 'one year cannot sit on log axes and are not plotted.';
        }
    }

    // Tech lead (2026-07-20): "put an asterisk on entities for which UEI is/is
    // not found, with asterisk on whichever is not the mode." Per rendered
    // table, whichever link kind (UEI-keyed vs name-search) is in the
    // MINORITY gets a visible asterisk and a footnote, so exceptions are
    // scannable and the common case stays clean. Uniform tables get nothing.
    function annotateUeiMode(scopeEl) {
        if (!scopeEl) return;
        scopeEl.querySelectorAll('.uei-flag, .uei-flag-note').forEach(function (el) { el.remove(); });
        // The dagger legend is independent of the UEI-mode asterisk, so emit it
        // first (before the uniform-table early return below can skip it).
        annotateMasksChildren(scopeEl);
        var linked = scopeEl.querySelectorAll('a.uei-linked');
        var unlinked = scopeEl.querySelectorAll('a.uei-unlinked');
        if (!linked.length || !unlinked.length) return;
        var minorityIsLinked = linked.length <= unlinked.length;
        var minority = minorityIsLinked ? linked : unlinked;
        var noteText = minorityIsLinked
            ? 'UEI-keyed entity: its link targets the exact entity on USASpending.'
            : 'Entity not yet UEI-keyed: its link is a USASpending name search, not an exact entity match.';
        minority.forEach(function (a) {
            var s = document.createElement('span');
            s.className = 'uei-flag';
            s.textContent = '*';
            s.title = noteText;
            s.setAttribute('aria-label', noteText);
            s.style.cssText = 'color:#b45309; font-weight:700; margin-left:2px;';
            a.insertAdjacentElement('afterend', s);
        });
        var p = document.createElement('p');
        p.className = 'uei-flag-note';
        p.textContent = '* ' + noteText;
        p.style.cssText = 'font-size:11px; color:#6b7280; margin-top:8px; line-height:1.4;';
        scopeEl.appendChild(p);
    }

    // Dagger legend for parent-UEI rollups that mask a corporate family (the †
    // set in contractorLink). Emitted once per table when any dagger is present,
    // so the marker is explained wherever it appears.
    function annotateMasksChildren(scopeEl) {
        if (!scopeEl) return;
        scopeEl.querySelectorAll('.masks-children-note').forEach(function (el) { el.remove(); });
        if (!scopeEl.querySelector('.masks-children-flag')) return;
        var p = document.createElement('p');
        p.className = 'masks-children-note';
        p.textContent = '† Government parent rollup: this line consolidates several child entities '
            + 'under one SAM.gov ultimate-parent UEI; its spending is the sum across the corporate family.';
        p.style.cssText = 'font-size:11px; color:#6b7280; margin-top:4px; line-height:1.4;';
        scopeEl.appendChild(p);
    }

    // Contractor consolidation. The prod default (_dedup2) is the government's
    // SAM.gov child->parent UEI rollup (data/contractor_parent_dag.json), which
    // replaced the old fuzzy name match on 2026-07-22. Rows carrying a UEI roll
    // up to their government-defined ultimate-parent UEI (zero string matching);
    // rows without a UEI keep a conservative exact-normalized-name grouping.
    // The ?dedup query flag lets PMs compare variants side by side without
    // a separate deployment.
    //   (no flag)         -> _dedup2  government parent-UEI rollup   (PROD DEFAULT)
    //   dedup=0 or =raw   -> raw USASpending records, no consolidation
    //   dedup=1           -> _dedup   conservative name match, net sum
    //   dedup=2           -> _dedup2  same as default; explicit
    //   dedup=3           -> _dedup3  fuzzy name match, positive-only sum
    var DEDUP_VARIANTS = {
        '1': { suffix: '_dedup',  label: 'conservative name match, net spending' },
        '2': { suffix: '_dedup2', label: 'government parent-UEI rollup, net spending' },
        '3': { suffix: '_dedup3', label: 'aggressive (fuzzy) name match, positive-only spending' }
    };
    var DEDUP_DEFAULT = { suffix: '_dedup2', label: 'government parent-UEI rollup, net spending', isDefault: true };
    var DEDUP_PARAM = new URLSearchParams(window.location.search).get('dedup');
    var DEDUP_OPT_OUT = (DEDUP_PARAM === '0' || DEDUP_PARAM === 'raw');
    var DEDUP_VARIANT;
    if (DEDUP_OPT_OUT) {
        DEDUP_VARIANT = null;
    } else if (DEDUP_PARAM && DEDUP_VARIANTS[DEDUP_PARAM]) {
        DEDUP_VARIANT = DEDUP_VARIANTS[DEDUP_PARAM];
    } else {
        DEDUP_VARIANT = DEDUP_DEFAULT;
    }
    var DEDUP_MODE = !!DEDUP_VARIANT;
    // Show the orange preview banner only for explicit non-default overrides
    // (?dedup=1 or ?dedup=3). The default fuzzy match is now prod and needs
    // no banner.
    var DEDUP_SHOW_BANNER = !!(DEDUP_PARAM && !DEDUP_OPT_OUT && DEDUP_PARAM !== '2');

    // Rewrite a data/contractors/<x>.json URL to its dedup-variant sibling when
    // a dedup flag is on. Leaves all other URLs alone.
    function dedupUrl(url) {
        if (!DEDUP_MODE) return url;
        if (url.indexOf('data/contractors/') === -1) return url;
        if (/_dedup\d?\.json/.test(url)) return url;
        return url.replace(/\.json(\?|$)/, DEDUP_VARIANT.suffix + '.json$1');
    }

    // Visible banner shown only for explicit non-default override variants
    // (?dedup=1 or ?dedup=3), with a link back to the default live view.
    // Built via DOM API so it works under CSP.
    function showDedupBanner() {
        if (document.getElementById('dedup-preview-banner')) return;
        var bar = document.createElement('div');
        bar.id = 'dedup-preview-banner';
        bar.style.cssText = 'background:#b45309;color:#fff;padding:10px 16px;' +
            'font-size:14px;font-weight:600;text-align:center;position:sticky;' +
            'top:0;z-index:2000;box-shadow:0 1px 4px rgba(0,0,0,0.2);';
        var label = document.createElement('span');
        label.textContent = 'PREVIEW: contractor deduplication (' + DEDUP_VARIANT.label + '). Split-name entries merged, spending summed. ';
        var link = document.createElement('a');
        link.href = window.location.pathname;  // same page, no ?dedup
        link.textContent = 'View the current live version';
        link.style.cssText = 'color:#fff;text-decoration:underline;';
        bar.appendChild(label);
        bar.appendChild(link);
        document.body.insertBefore(bar, document.body.firstChild);
    }

    // Live API integration state
    var liveContractorData = new Map(); // Cache for live contractor data
    var currentPagination = {
        page: 1,
        limit: 20,
        totalResults: 0,
        hasMore: false
    };
    var useLiveAPI = true; // Feature flag - can be disabled if needed

    function formatAmount(amount) {
        if (!amount) return 'N/A';
        var abs = Math.abs(amount);
        var sign = amount < 0 ? '-' : '';
        if (abs >= 1e12) return sign + '$' + (abs / 1e12).toFixed(2) + 'T';
        if (abs >= 1e9) return sign + '$' + (abs / 1e9).toFixed(1) + 'B';
        if (abs >= 1e6) return sign + '$' + (abs / 1e6).toFixed(1) + 'M';
        if (abs >= 1e3) return sign + '$' + (abs / 1e3).toFixed(0) + 'K';
        return sign + '$' + abs.toLocaleString();
    }

    function truncate(str, maxLen) {
        if (!str || str.length <= maxLen) return str;
        return str.slice(0, maxLen - 1) + '\u2026';
    }

    // Axis labels for PSC categories (VQA M3). Tail-truncation is wrong here:
    // several PSC names share a long prefix and diverge only at the end, e.g.
    //   IT AND TELECOM - BUSINESS APPLICATION/APPLICATION DEVELOPMENT SUPPORT...
    //   IT AND TELECOM - BUSINESS APPLICATION SOFTWARE (PERPETUAL LICENSE...)
    //   IT AND TELECOM - BUSINESS APPLICATION/APPLICATION DEVELOPMENT SOFTWARE...
    // Cutting from the front rendered all three as the same axis text on 8 of
    // the 14 agencies. Eliding the MIDDLE keeps both the identifying head and
    // the distinguishing tail. Full name remains in the tooltip either way.
    function categoryAxisLabel(name, maxLen) {
        var s = cleanCategoryName(name);
        if (!s || s.length <= maxLen) return s;
        var tail = Math.floor((maxLen - 1) * 0.4);
        var head = maxLen - 1 - tail;
        return s.slice(0, head).replace(/[ ,\-/]+$/, '')
            + '\u2026' + s.slice(s.length - tail).replace(/^[ ,\-/]+/, '');
    }

    function cleanCategoryName(name) {
        if (!name) return '';
        // VQA M3: stripping "SUPPORT- PROFESSIONAL: " left PSC R499 rendering as
        // the bare word "OTHER", which is the single largest bar on the default
        // (HHS) view and told the reader nothing. Keep a qualifier for it.
        if (/^SUPPORT- PROFESSIONAL: OTHER$/i.test(name.trim())) {
            return 'Professional Support: Other';
        }
        return name
            .replace(/^IT AND TELECOM - /, 'IT: ')
            .replace(/^SUPPORT- PROFESSIONAL: /, '')
            .replace(/^SUPPORT- MANAGEMENT: /, 'Mgmt: ')
            .replace(/^TRANSPORTATION\/TRAVEL\/RELOCATION- /, 'Travel: ')
            .replace(/^MAINT\/REPAIR\/REBUILD OF EQUIPMENT- /, 'Maint: ')
            .replace(/^ARCHITECT AND ENGINEERING- GENERAL: /, 'A&E: ')
            .replace(/^CONSTRUCTION OF /, 'Construction: ')
            .replace(/^MAINTENANCE OF /, 'Maintenance: ')
            .replace(/^SOCIAL- /, 'Social: ')
            .replace(/^HOUSEKEEPING- /, '')
            .replace(/^OPERATION OF /, 'Ops: ')
            .replace(/\(LABOR\)$/, '')
            .trim();
    }


    // ============================================================================
    // ENTRY (init)
    // ============================================================================
    async function init() {
        var select = document.getElementById('contract-agency-select');
        if (!select) return;

        loadAgencySet();

        // Multi-agency scatter is independent of the agency selector;
        // fire-and-forget so a scatter-data failure never blocks the tables.
        initFyScatter();

        if (DEDUP_SHOW_BANNER) showDedupBanner();

        try {
            // Load static data as fallback and for non-contractor features
            var results = await Promise.all([
                fetch('data/usaspending_contracts.json').then(function (r) { return r.json(); }),
                fetch('data/usaspending_subagency.json').then(function (r) { return r.json(); }),
                fetch('data/usaspending_changes.json').then(function (r) { return r.json(); }).catch(function () { return null; }),
                fetch('data/contractors/rollup_index.json').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
            ]);
            contractsData = results[0];
            subagencyData = results[1];
            changesData = results[2];
            if (results[3] && Array.isArray(results[3].agencies)) rollupKeys = results[3].agencies;
            var rollupNote = document.getElementById('top-contractors-coverage');
            if (rollupNote && rollupKeys && window.CFO_ACT && window.CFO_ACT.coverageNote) {
                window.CFO_ACT.coverageNote(rollupNote, rollupKeys, { source: 'the full Top Contractors table' });
            }

            console.log('Static contract data loaded as fallback');
        } catch (e) {
            console.warn('Contract display: could not load static data fallback', e);
            // Continue without fallback data
        }

        // Populate agency selector, alphabetical by the name shown
        // (REL.tgI.3). AGENCY_IDS keeps the CFO Act order for everything else.
        var selectorIds = AGENCY_IDS.slice().sort(function (a, b) {
            return (AGENCY_NAMES[a] || a).localeCompare(AGENCY_NAMES[b] || b);
        });
        for (var i = 0; i < selectorIds.length; i++) {
            var id = selectorIds[i];
            if (!contractsData.agencies[id]) continue;
            var opt = document.createElement('option');
            opt.value = id;
            opt.textContent = AGENCY_NAMES[id] || id;
            select.appendChild(opt);
        }

        select.addEventListener('change', function () {
            if (this.value) {
                // WALK.5/6: tear down the empty-state CTA and reveal the charts
                // the first time (and every time) a real agency is chosen.
                hideAgencyEmptyState();
                currentAgency = this.value;
                renderAgency(this.value);
            } else {
                // Back to the placeholder option: restore the CTA.
                currentAgency = null;
                showAgencyEmptyState();
            }
        });

        // Wire up toggle buttons. Selected state is the .active class (see
        // css/styles.css) rather than inline styles, so it can be set on first
        // paint instead of only after a click (VQA H4).
        var toggleBtns = document.querySelectorAll('.contract-toggle');
        function setActiveToggle(view) {
            toggleBtns.forEach(function (b) {
                var on = b.getAttribute('data-view') === view;
                b.classList.toggle('active', on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
        }
        toggleBtns.forEach(function (btn) {
            btn.addEventListener('click', function () {
                currentView = btn.getAttribute('data-view');
                setActiveToggle(currentView);
                updateSectionTitle();
                if (currentAgency) renderAgency(currentAgency);
            });
        });
        setActiveToggle(currentView);

        // WALK.5 + WALK.6 (tech-lead walkthrough 2026-08-07): open BLANK with a
        // call-to-action instead of auto-loading an agency. This reverses PM
        // ticket 4.4.2 (2026-06-23, "default to HHS"): the tech lead found that a
        // pre-filled default reads as broken and that users do not notice the
        // "Select agency" affordance without a prompt. So we leave the selector
        // on its empty option and show a "Select an agency to begin" panel; the
        // charts/table render only once the user picks one (the change handler
        // above calls renderAgency and hides the empty state).
        currentAgency = null;
        select.value = '';
        showAgencyEmptyState();
    }

    // The empty/CTA state shown before any agency is selected (WALK.5/6). Hides
    // the chart grid + contractor container and drops in a prompt panel that
    // points at the Agency dropdown. Re-run with `false` to tear it down once an
    // agency is chosen.
    function showAgencyEmptyState() {
        var singleView = document.getElementById('single-agency-view');
        var container = document.getElementById('top-contractors-container');
        if (singleView) singleView.style.display = 'none';
        if (container) container.innerHTML = '';

        var host = document.getElementById('contract-section');
        if (!host || document.getElementById('contract-empty-state')) return;
        var cta = document.createElement('div');
        cta.id = 'contract-empty-state';
        cta.setAttribute('role', 'status');
        cta.style.cssText = 'margin-top:20px; padding:40px 24px; text-align:center; ' +
            'background:#f9fafb; border:1px dashed #d1d5db; border-radius:8px; color:#4b5563;';
        cta.innerHTML =
            '<div style="font-size:15px; font-weight:600; color:#1f2937; margin-bottom:6px;">' +
            'Select an agency to begin</div>' +
            '<div style="font-size:13px;">Use the <strong>Agency</strong> dropdown above to see its ' +
            'contract spending, top categories, subagencies, and contractors.</div>';
        // Place the prompt right under the controls, ahead of the (hidden) charts.
        var anchor = document.getElementById('single-agency-view');
        if (anchor && anchor.parentNode) {
            anchor.parentNode.insertBefore(cta, anchor);
        } else {
            host.appendChild(cta);
        }
    }

    function hideAgencyEmptyState() {
        var cta = document.getElementById('contract-empty-state');
        if (cta && cta.parentNode) cta.parentNode.removeChild(cta);
        var singleView = document.getElementById('single-agency-view');
        // Only reveal the chart grid for the single-agency views; the comparison
        // view manages its own containers.
        if (singleView && currentView !== 'comparison') singleView.style.display = 'grid';
    }

    function longDate(iso) {
        var parts = iso.split('-').map(Number);
        var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
            'August', 'September', 'October', 'November', 'December'];
        return months[parts[1] - 1] + ' ' + parts[2] + ', ' + parts[0];
    }

    function updatePeriodNote() {
        var note = document.getElementById('contract-period-note');
        if (!note) return;
        note.hidden = !contractorPeriod;
        if (!contractorPeriod) return;
        note.textContent = 'This table compares ' + longDate(contractorPeriod.currentStart) + ' to ' +
            longDate(contractorPeriod.currentEnd) + ' (' + contractorPeriod.currentYear +
            ') with the same months a year earlier, ' + longDate(contractorPeriod.previousStart) + ' to ' +
            longDate(contractorPeriod.previousEnd) + ' (' + contractorPeriod.previousYear +
            '), because contract figures for the whole of ' + contractorPeriod.currentYear +
            ' are not yet complete. The charts and the scatter plot on this page compare the whole of FY2024 and FY2025.';
    }

    function updateSectionTitle() {
        var title = document.getElementById('contract-section-title');
        if (!title) return;
        if (currentView === 'changes') {
            title.textContent = contractorPeriod
                ? 'Contract Value Changes (' + contractorPeriod.previousYear + ' vs ' +
                    contractorPeriod.currentYear + ', ' + contractorPeriod.months + ')'
                : 'Contract Value Changes (FY2024 vs FY2025)';
        } else if (currentView === 'comparison') {
            title.textContent = 'Multi-Agency Contract Analysis';
        } else {
            title.textContent = 'Contract Spending (FY2025)';
        }
    }


    // ============================================================================
    // AGENCY RENDER + CHARTS
    // ============================================================================
    function renderAgency(agencyId) {
        // Ticket 4.4.5: a facet filter is scoped to one agency+view; clear it on
        // any agency/view switch so the table doesn't show a stale facet.
        facetFilter = null;
        if (currentView === 'comparison') {
            // Switch to comparison view
            if (window.AgencyComparison) {
                window.AgencyComparison.showComparisonView(agencyId);
            }
        } else {
            // Hide comparison view
            if (window.AgencyComparison) {
                window.AgencyComparison.hideComparisonView();
            }

            if (currentView === 'changes' && changesData) {
                renderCategoryChangesChart(agencyId);
                renderSubagencyChangesChart(agencyId);
                // Use live API for contractor changes too
                renderContractorsTable(agencyId).catch(function(error) {
                    console.error('Error rendering contractor changes:', error);
                    // Fallback to static changes table
                    renderContractorsChangesTable(agencyId);
                });
            } else {
                renderCategoryChart(agencyId);
                renderSubagencyChart(agencyId);
                // Async call to live contractor table
                renderContractorsTable(agencyId).catch(function(error) {
                    console.error('Error rendering contractors table:', error);
                });
            }
            renderAwardOutlaysPanel(agencyId);
        }
    }

    // --- FY2025 snapshot views ---

    function renderCategoryChart(agencyId) {
        var canvas = document.getElementById('contract-categories-chart');
        if (!canvas || typeof Chart === 'undefined') return;

        var agency = contractsData && contractsData.agencies && contractsData.agencies[agencyId];
        if (!agency) return;

        var isNaics = categoryDim === 'naics';
        var source = isNaics ? (agency.spending_by_naics || []) : (agency.spending_by_category || []);
        var categories = source.slice(0, 10);
        var labels = categories.map(function (c) { return categoryAxisLabel(c.name, 48); });
        var amounts = categories.map(function (c) { return c.amount; });
        var color = AGENCY_COLORS[agencyId] || '#6b7280';

        if (categoryChart) categoryChart.destroy();

        categoryChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    data: amounts,
                    backgroundColor: color + 'cc',
                    borderColor: color,
                    borderWidth: 1
                }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                // Ticket 4.4.5 + REL.jnsB.2: filtering is wired via a canvas-level
                // click listener (wireRowLabelClick, installed after creation) so a
                // click on the y-axis LABEL filters too, not only a click on the bar.
                // Chart's own options.onClick fires only inside the plot area, which
                // is why the label (in the left gutter) previously did nothing.
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            title: function (items) {
                                var idx = items[0].dataIndex;
                                return cleanCategoryName(categories[idx].name);
                            },
                            label: function (ctx) {
                                return formatAmount(ctx.raw);
                            },
                            afterLabel: function () { return 'Click to filter contractors'; }
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: {
                            font: { size: 10 },
                            callback: function (v) { return formatAmount(v); }
                        }
                    },
                    y: {
                        ticks: { font: { size: 10 } }
                    }
                }
            }
        });
        // REL.jnsB.2: bar OR label click filters (see wireRowLabelClick).
        wireRowLabelClick(categoryChart, function (idx) {
            var cat = categories[idx];
            if (cat) applyFacetFilter(agencyId, isNaics ? 'by_naics' : 'by_category', cat.name);
        });

        var card = canvas.closest('div[style*="background"]');
        if (card) {
            var h4 = card.querySelector('h4');
            if (h4) h4.textContent = isNaics ? 'Top Industries (NAICS)' : 'Top Contract Categories';
        }
    }

    // SME.1: the PSC | NAICS toggle above the category chart.
    function setupCategoryDimToggle() {
        var wrap = document.getElementById('category-dim-toggle');
        if (!wrap) return;
        var buttons = wrap.querySelectorAll('button[data-category-dim]');
        buttons.forEach(function (btn) {
            btn.addEventListener('click', function () {
                var dim = btn.getAttribute('data-category-dim');
                if (dim === categoryDim) return;
                categoryDim = dim;
                buttons.forEach(function (b) {
                    var active = b === btn;
                    b.setAttribute('aria-selected', active ? 'true' : 'false');
                    // Site pill pattern: .view-tab.active carries the highlight
                    // (bulletin-system.css overrides inline colors with !important).
                    b.classList.toggle('active', active);
                });
                // A facet from the other coding no longer matches the chart.
                facetFilter = null;
                if (currentAgency) {
                    renderCategoryChart(currentAgency);
                    renderContractorsTable(currentAgency).catch(function () {});
                }
            });
        });
    }

    function renderSubagencyChart(agencyId) {
        var canvas = document.getElementById('subagency-spending-chart');
        if (!canvas || typeof Chart === 'undefined') return;

        var agency = subagencyData && subagencyData.agencies && subagencyData.agencies[agencyId];
        if (!agency || !agency.subagencies || agency.subagencies.length === 0) {
            if (subagencyChart) subagencyChart.destroy();
            subagencyChart = null;
            var card = canvas.closest('div[style*="background"]');
            if (card) card.querySelector('h4').textContent = 'Contract Value by Subagency (no data)';
            return;
        }

        var card = canvas.closest('div[style*="background"]');
        if (card) card.querySelector('h4').textContent = 'Contract Value by Subagency';

        var subs = agency.subagencies.slice(0, 15);
        var labels = subs.map(function (s) { return truncate(s.name, 40); });
        var amounts = subs.map(function (s) { return s.amount; });
        var color = AGENCY_COLORS[agencyId] || '#6b7280';

        var colors = subs.map(function (_, i) {
            var opacity = 0.9 - (i * 0.04);
            return color + Math.round(opacity * 255).toString(16).padStart(2, '0');
        });

        if (subagencyChart) subagencyChart.destroy();

        subagencyChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    data: amounts,
                    backgroundColor: colors,
                    borderColor: color,
                    borderWidth: 1
                }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                // Ticket 4.4.5 + REL.jnsB.2: filtering wired via canvas-level click
                // (wireRowLabelClick below) so the subagency LABEL filters too, same
                // as the category chart.
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            title: function (items) {
                                var idx = items[0].dataIndex;
                                return subs[idx].name;
                            },
                            label: function (ctx) {
                                return formatAmount(ctx.raw);
                            },
                            afterLabel: function () { return 'Click to filter contractors'; }
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: {
                            font: { size: 10 },
                            callback: function (v) { return formatAmount(v); }
                        }
                    },
                    y: {
                        ticks: { font: { size: 10 } }
                    }
                }
            }
        });
        // REL.jnsB.2: bar OR label click filters (see wireRowLabelClick).
        wireRowLabelClick(subagencyChart, function (idx) {
            var sub = subs[idx];
            if (sub) applyFacetFilter(agencyId, 'by_subagency', sub.name);
        });
    }


    // ============================================================================
    // FACET FILTER (ticket 4.4.5): click a category/subagency to filter the table
    // ============================================================================

    // Apply a facet filter: lazy-load the faceted data, then render the clicked
    // subagency's or category's top contractors into the contractor table, with
    // a clear-filter banner. dim is 'by_subagency', 'by_category' or 'by_naics'.
    function applyFacetFilter(agencyId, dim, name) {
        // Load both the facet data and the recipient link map before rendering
        // (4.5/4.5.2), so facet-filtered contractor names link on first paint.
        Promise.all([loadFaceted(), loadRecipients()]).then(function (both) {
            var data = both[0];
            var agency = data && data.agencies && data.agencies[agencyId];
            var rows = agency && agency[dim] && agency[dim][name];
            var container = document.getElementById('top-contractors-container');
            if (!container) return;
            if (!rows || !rows.length) {
                // Honest: some facets have no contract data (e.g. a subagency
                // that only makes grants). Say so rather than showing an empty table.
                facetFilter = { dim: dim, name: name, agencyId: agencyId };
                container.innerHTML = facetBanner(dim, name)
                    + '<p style="padding:16px; color:#6b7280; font-size:13px;">No contract awards for this '
                    + (dim === 'by_subagency' ? 'subagency' : dim === 'by_naics' ? 'industry' : 'spending category') + ' in FY2025.</p>';
                wireFacetClear(agencyId);
                return;
            }
            facetFilter = { dim: dim, name: name, agencyId: agencyId };
            renderFacetTable(agencyId, dim, name, rows);
        });
    }

    function facetBanner(dim, name) {
        var label = dim === 'by_subagency' ? 'Subagency' : dim === 'by_naics' ? 'Industry (NAICS)' : 'Spending category';
        return '<div class="ledger-sortbar" style="align-items:center;">'
            + '<span class="ledger-chip">' + escapeHtml(label) + ': <strong>' + escapeHtml(name) + '</strong></span>'
            + '<button type="button" id="facet-clear-btn" class="export-btn" title="Clear this filter">'
            + '&times; Clear filter</button>'
            + '</div>';
    }

    function renderFacetTable(agencyId, dim, name, rows) {
        var container = document.getElementById('top-contractors-container');
        var html = '<div class="ledger-wrap">'
            + '<header class="ledger-masthead">'
            + '<h4 class="ledger-title">Top Contractors <em>&middot; ' + escapeHtml(AGENCY_NAMES[agencyId] || agencyId) + '</em></h4>'
            + '<div class="ledger-meta">Filtered &middot; FY2025 &middot; USASpending</div>'
            + '</header>'
            + facetBanner(dim, name)
            + '<div class="ledger-scroll"><table class="ledger"><thead><tr>'
            + '<th class="col-name">Contractor</th><th>Amount (FY2025)</th>'
            + '</tr></thead><tbody>';
        rows.forEach(function (c) {
            var amtColor = c.amount < 0 ? '#dc2626' : '#1f2937';
            html += '<tr><td>' + contractorLink(c) + '</td>'
                + '<td class="ledger-amt" style="color:' + amtColor + ';">' + formatAmount(c.amount) + '</td></tr>';
        });
        html += '</tbody></table></div></div>';
        container.innerHTML = html;
        wireFacetClear(agencyId);
        annotateUeiMode(container);
    }

    function wireFacetClear(agencyId) {
        var btn = document.getElementById('facet-clear-btn');
        if (btn) {
            btn.addEventListener('click', function () {
                facetFilter = null;
                renderContractorsTable(agencyId); // restore the full agency table
            });
        }
    }


    // ============================================================================
    // CONTRACTORS TABLE (Live API Integration)
    // ============================================================================
    async function renderContractorsTable(agencyId) {
        var container = document.getElementById('top-contractors-container');
        if (!container) return;

        currentAgency = agencyId;

        // Show loading state
        if (typeof window.ContractorLoading !== 'undefined') {
            window.ContractorLoading.showTableSkeleton('top-contractors-container');
        } else {
            container.innerHTML = '<div style="text-align: center; padding: 32px;">Loading contractors...</div>';
        }

        // Tickets 4.5/4.5.2: ensure the name->recipient map is loaded before any
        // row renders, so contractor names link to their USASpending profiles on
        // first paint. Cached after the first call; degrades to keyword-search
        // links if the map is unavailable.
        await loadRecipients();

        // REL.tgD.2: the changes view prefers the October to June pair where
        // both files exist; any other agency keeps the whole-year comparison.
        contractorPeriod = null;
        // Whole-year views must never reuse October to June rows.
        if (window.unlimitedContractorData && window.unlimitedContractorData[agencyId] &&
            window.unlimitedContractorData[agencyId].period) {
            delete window.unlimitedContractorData[agencyId];
            delete unlimitedTableData[agencyId];
        }
        if (currentView === 'changes') {
            var octJun = await loadOctJunPair(agencyId);
            if (currentView !== 'changes' || currentAgency !== agencyId) return;
            if (octJun) {
                showOctJunPair(agencyId, octJun);
                return;
            }
        }
        updateSectionTitle();
        updatePeriodNote();

        try {
            var contractorsData;

            // No parent-UEI rollup for this agency yet (batch B6 of
            // [internal note, not in this copy]): skip the preview/rollup files and the
            // API, which would only 404, and show the top-10 summary below.
            var hasRollup = !rollupKeys || rollupKeys.indexOf(agencyId) !== -1;

            // Try progressive contractor data loading (fast preview + background unlimited)
            if (hasRollup) try {
                contractorsData = await loadProgressiveContractorData(agencyId);
                if (contractorsData && contractorsData.contractors.length > 0) {
                    console.log(`Progressive loading initiated for ${agencyId}`);
                    return; // Progressive loading handles rendering
                }
            } catch (unlimitedError) {
                console.warn('Progressive contractor data loading failed, trying live API:', unlimitedError.message);
            }

            // Try live API as backup (if available and enabled)
            if (hasRollup && useLiveAPI && typeof window.ContractorAPI !== 'undefined') {
                try {
                    if (currentView === 'changes') {
                        // For comparison view, fetch both years
                        contractorsData = await window.ContractorAPI.fetchContractorComparison(agencyId, 2025, 2024);
                        renderLiveContractorsTable(agencyId, contractorsData.contractors, true);
                    } else {
                        // For snapshot view, fetch current year with pagination
                        contractorsData = await window.ContractorAPI.fetchContractors(agencyId, {
                            fiscalYear: 2025,
                            limit: currentPagination.limit,
                            page: currentPagination.page,
                            all: currentPagination.limit === -1
                        });

                        // Update pagination state
                        currentPagination.totalResults = contractorsData.pagination?.totalResults || 0;
                        currentPagination.hasMore = contractorsData.pagination?.hasMore || false;

                        liveContractorData.set(agencyId, contractorsData);
                        renderLiveContractorsTable(agencyId, contractorsData.contractors, false);
                    }

                    // Cache the data
                    liveContractorData.set(agencyId, contractorsData);
                    return;

                } catch (apiError) {
                    console.warn('Live API failed, falling back to static data:', apiError.message);
                    // Continue to static fallback below
                }
            }

            // Fallback to static data
            var agency = contractsData && contractsData.agencies && contractsData.agencies[agencyId];
            if (!agency || !agency.top_contractors || agency.top_contractors.length === 0) {
                container.innerHTML = '<div style="text-align: center; padding: 32px; color: #6b7280;">No contractor data available for ' + (AGENCY_NAMES[agencyId] || agencyId) + '</div>';
                return;
            }

            // Create enhanced contractors data with FY2024 comparison
            var contractorsWithComparison = enhanceContractorsWithComparison(agency.top_contractors, agencyId);
            renderStaticContractorsTable(agencyId, contractorsWithComparison);

        } catch (error) {
            console.error('Error rendering contractors table:', error);
            if (typeof window.ContractorLoading !== 'undefined') {
                window.ContractorLoading.showError('top-contractors-container', error.message, !!contractsData);
            } else {
                container.innerHTML = '<div style="text-align: center; padding: 32px; color: #dc2626;">Error loading contractor data: ' + error.message + '</div>';
            }
        }
    }

    // Render live contractor data with pagination controls
    function renderLiveContractorsTable(agencyId, contractors, isComparison) {
        var container = document.getElementById('top-contractors-container');
        if (!container) return;

        // Sort contractors for consistent display
        if (isComparison) {
            // Ticket 4.4.8: default the FY24-vs-FY25 comparison to biggest GAINERS
            // first (signed change desc), so the biggest losers are exactly one
            // click away (click the Change column once -> signed asc). Previously
            // this defaulted to magnitude (abs), which mixed gainers and losers.
            contractors.sort(function (a, b) {
                return (b.change_amount || 0) - (a.change_amount || 0);
            });
        } else {
            // Sort by amount for snapshot view
            contractors.sort(function (a, b) {
                return (b.amount || 0) - (a.amount || 0);
            });
        }

        var tableId = 'contractors-table-' + agencyId;
        // The label names the year the API says it served (outside review,
        // 2026-12-13: it used to say FY2025 over fiscal 2024 rows). The data
        // is a pre-fetched USASpending file, so the label no longer says Live.
        var servedFy = (liveContractorData.get(agencyId) || {}).fiscal_year;
        var metaText = isComparison ? 'FY2024 &rarr; FY2025 &middot; USASpending' :
            (servedFy ? 'FY' + servedFy + ' &middot; USASpending' : 'USASpending');

        var html = '<div class="ledger-wrap">' +
            '<header class="ledger-masthead">' +
              '<h4 class="ledger-title">Top Contractors <em>&middot; ' + escapeHtml(AGENCY_NAMES[agencyId] || agencyId) + '</em></h4>' +
              '<div class="ledger-meta">' + metaText + '</div>' +
            '</header>';

        html += renderFilterBar(agencyId);
        html += '<div class="ledger-sortbar">' +
              '<span class="ledger-filter-status" id="filter-status-' + agencyId + '"></span>' +
            '</div>';

        // Add pagination controls
        if (!isComparison && typeof window.ContractorPagination !== 'undefined') {
            html += '<div id="contractor-pagination-top"></div>';
        }

        html += '<div class="ledger-scroll">' +
            '<table id="' + tableId + '" class="ledger">' +
            '<thead><tr>' +
              '<th data-sort-col="name" class="col-name">Contractor <span class="ledger-arrow" id="sort-name-' + agencyId + '">&#8597;</span></th>';

        if (isComparison) {
            html += '<th data-sort-col="fy24">FY24 <span class="ledger-arrow" id="sort-fy24-' + agencyId + '">&#8597;</span></th>' +
                   '<th data-sort-col="fy25">FY25 <span class="ledger-arrow" id="sort-fy25-' + agencyId + '">&#8597;</span></th>' +
                   '<th data-sort-col="change_amount" class="active">Change ($) <span class="ledger-arrow" id="sort-change_amount-' + agencyId + '">&#9660;</span></th>' +
                   '<th data-sort-col="change_pct">Change (%) <span class="ledger-arrow" id="sort-change_pct-' + agencyId + '">&#8597;</span></th>';
        } else {
            html += '<th data-sort-col="amount" class="active">Amount <span class="ledger-arrow" id="sort-amount-' + agencyId + '">&#9660;</span></th>';
        }

        html += '</tr></thead><tbody id="' + tableId + '-body">';

        contractors.forEach(function (contractor) {
            if (isComparison) {
                html += renderLedgerRow(contractor);
            } else {
                html += renderSimpleLedgerRow(contractor);
            }
        });

        html += '</tbody></table></div></div>';
        container.innerHTML = html;

        // Add pagination controls if not comparison view
        if (!isComparison && typeof window.ContractorPagination !== 'undefined') {
            window.ContractorPagination.render('contractor-pagination-top', currentPagination,
                function(newPage) { handlePageChange(agencyId, newPage); },
                function(newLimit) { handleLimitChange(agencyId, newLimit); }
            );
        }

        // Store data for sorting
        window.contractorsData = window.contractorsData || {};
        window.contractorsData[agencyId] = contractors;

        // Wire up sort handlers
        var table = document.getElementById(tableId);
        if (table) {
            table.querySelectorAll('th[data-sort-col]').forEach(function (th) {
                th.addEventListener('click', function () {
                    sortContractorsTable(agencyId, th.getAttribute('data-sort-col'));
                });
            });
        }

        wireFilterBar(agencyId);
        applyContractorFilter(agencyId);
    }

    // Render static contractor data (fallback)
    function renderStaticContractorsTable(agencyId, contractorsWithComparison) {
        // Ticket 4.4.8: default to biggest GAINERS first (signed change desc);
        // biggest losers are one click away (click Change -> signed asc). Rows
        // with both FY24 and FY25 still sort ahead of single-year rows.
        contractorsWithComparison.sort(function (a, b) {
            var aHasBoth = !!(a.fy24_amount && a.fy25_amount);
            var bHasBoth = !!(b.fy24_amount && b.fy25_amount);
            if (aHasBoth !== bHasBoth) return aHasBoth ? -1 : 1;
            return (b.change_amount || 0) - (a.change_amount || 0);
        });

        window.currentSort = window.currentSort || {};
        window.currentSort[agencyId + '_change_amount'] = 'desc';

        var tableId = 'contractors-table-' + agencyId;
        var container = document.getElementById('top-contractors-container');

        var html = '<div class="ledger-wrap">' +
            '<header class="ledger-masthead">' +
              '<h4 class="ledger-title">Top Contractors <em>&middot; ' + escapeHtml(AGENCY_NAMES[agencyId] || agencyId) + '</em></h4>' +
              '<div class="ledger-meta">FY2024 &rarr; FY2025 &middot; USASpending (Static Data)</div>' +
            '</header>' +
            // B5: an agency without a parent-UEI rollup gets only this top-10
            // summary (registrations listed separately, no family-tree links).
            (rollupKeys && rollupKeys.indexOf(agencyId) === -1
                ? '<p class="coverage-note" data-rollup-missing="' + escapeHtml(agencyId) + '" style="font-size: 12px; color: #92400e; margin: 4px 0 8px;">' +
                  'The full table, with contractors rolled up to their parent company, is not yet available for ' +
                  escapeHtml(AGENCY_NAMES[agencyId] || agencyId) +
                  '. Shown: its top 10 contractors by FY2025 contract value, each entity registration listed separately.</p>'
                : '') +
            renderFilterBar(agencyId) +
            '<div class="ledger-sortbar">' +
              '<span class="ledger-chip">Sorted by <strong>Change&nbsp;($)</strong> &darr; biggest gainers first</span>' +
              '<span>click Change again for biggest losers; click any column to re-sort</span>' +
              '<span class="ledger-filter-status" id="filter-status-' + agencyId + '"></span>' +
            '</div>' +
            '<div class="ledger-scroll">' +
            '<table id="' + tableId + '" class="ledger">' +
            '<thead><tr>' +
              '<th data-sort-col="name" class="col-name">Contractor <span class="ledger-arrow" id="sort-name-' + agencyId + '">&#8597;</span></th>' +
              '<th data-sort-col="fy24">FY24 <span class="ledger-arrow" id="sort-fy24-' + agencyId + '">&#8597;</span></th>' +
              '<th data-sort-col="fy25">FY25 <span class="ledger-arrow" id="sort-fy25-' + agencyId + '">&#8597;</span></th>' +
              '<th data-sort-col="change_amount" class="active">Change ($) <span class="ledger-arrow" id="sort-change_amount-' + agencyId + '">&#9660;</span></th>' +
              '<th data-sort-col="change_pct">Change (%) <span class="ledger-arrow" id="sort-change_pct-' + agencyId + '">&#8597;</span></th>' +
            '</tr></thead><tbody id="' + tableId + '-body">';

        contractorsWithComparison.forEach(function (c) {
            html += renderLedgerRow(c);
        });

        html += '</tbody></table></div></div>';
        container.innerHTML = html;

        // Store data for sorting
        window.contractorsData = window.contractorsData || {};
        window.contractorsData[agencyId] = contractorsWithComparison;

        // Wire up sort handlers
        var table = document.getElementById(tableId);
        if (table) {
            table.querySelectorAll('th[data-sort-col]').forEach(function (th) {
                th.addEventListener('click', function () {
                    sortContractorsTable(agencyId, th.getAttribute('data-sort-col'));
                });
            });
        }

        wireFilterBar(agencyId);
        applyContractorFilter(agencyId);
    }

    // Render simple ledger row for snapshot view (no comparison data)
    function renderSimpleLedgerRow(contractor) {
        return '<tr>' +
                 '<td>' + contractorLink(contractor) + '</td>' +
                 '<td class="ledger-amt">' + formatAmount(contractor.amount) + '</td>' +
               '</tr>';
    }

    // Pagination handlers
    async function handlePageChange(agencyId, newPage) {
        currentPagination.page = newPage;
        await renderContractorsTable(agencyId);
    }

    async function handleLimitChange(agencyId, newLimit) {
        currentPagination.limit = newLimit;
        currentPagination.page = 1; // Reset to first page
        await renderContractorsTable(agencyId);
    }

    function handleUnlimitedLimitChange(agencyId, newLimit) {
        currentPagination.limit = newLimit;
        currentPagination.page = 1; // Reset to first page

        // Re-render the current unlimited data with new pagination
        var currentData = window.unlimitedContractorData && window.unlimitedContractorData[agencyId];
        if (currentData && currentData.contractors) {
            showProgressiveContractorsTable(agencyId, currentData, LoadingStates.FULL);
        }
    }

    function handleUnlimitedPageChange(agencyId, newPage) {
        currentPagination.page = newPage;

        // Re-render the current unlimited data with new page
        var currentData = window.unlimitedContractorData && window.unlimitedContractorData[agencyId];
        if (currentData && currentData.contractors) {
            showProgressiveContractorsTable(agencyId, currentData, LoadingStates.FULL);
        }
    }

    // --- Helper functions for enhanced contractors table ---

    function renderLedgerRow(c) {
        if (c.fy24_unknown) {
            // Top-10 summary row whose FY2024 amount is not in the summary.
            return '<tr>' +
                '<td class="ledger-name">' + contractorLink(c) + '</td>' +
                '<td class="ledger-num fy24 muted" title="Not in this agency\'s FY2024 top 10">n/a</td>' +
                '<td class="ledger-num fy25">' + formatAmount(c.fy25_amount) + '</td>' +
                '<td class="ledger-change muted" title="Not in this agency\'s FY2024 top 10">n/a</td>' +
                '<td class="ledger-num ledger-pct muted">n/a</td>' +
                '</tr>';
        }
        var hasFy24 = !!c.fy24_amount;
        var changeClass = !hasFy24 ? 'new'
            : c.change_amount > 0 ? 'gained'
            : c.change_amount < 0 ? 'declined'
            : '';
        var pctClass = !hasFy24 ? 'muted'
            : c.change_pct > 0 ? 'gained'
            : c.change_pct < 0 ? 'declined'
            : 'muted';
        var changeText = hasFy24
            ? (c.change_amount >= 0 ? '+' : '−') + formatAmount(Math.abs(c.change_amount))
            : 'new entrant';
        var pctText = hasFy24
            ? (c.change_pct >= 0 ? '+' : '−') + Math.abs(c.change_pct).toFixed(1) + '%'
            : '—';
        var fy24Text = hasFy24 ? formatAmount(c.fy24_amount) : '—';
        var newPill = hasFy24 ? '' : '<span class="ledger-pill-new">NEW</span>';

        return '<tr>' +
            '<td class="ledger-name">' + contractorLink(c) + newPill + '</td>' +
            '<td class="ledger-num fy24' + (hasFy24 ? '' : ' muted') + '">' + fy24Text + '</td>' +
            '<td class="ledger-num fy25">' + formatAmount(c.fy25_amount) + '</td>' +
            '<td class="ledger-change ' + changeClass + '">' + changeText + '</td>' +
            '<td class="ledger-num ledger-pct ' + pctClass + '">' + pctText + '</td>' +
            '</tr>';
    }


    // ============================================================================
    // COMPARISON HELPERS (FY24 vs FY25)
    // ============================================================================
    function enhanceContractorsWithComparison(fy25contractors, agencyId) {
        // Load FY2024 data if not already loaded
        if (!window.contractsFy24Data) {
            // We'll load this synchronously since we need it for the comparison
            loadContractsFy24Data();
        }

        var fy24contractors = window.contractsFy24Data &&
                            window.contractsFy24Data.agencies &&
                            window.contractsFy24Data.agencies[agencyId] &&
                            window.contractsFy24Data.agencies[agencyId].top_contractors || [];

        // Lookup for FY24 contractors. Rows carrying a UEI (agencies added in
        // B5) pair by UEI. Otherwise pair by name, but only a name that appears
        // once in each year: two registrations can share a name (NASA lists
        // THE BOEING COMPANY twice), and a name map would hand both the same
        // FY2024 amount.
        var fy24Map = {};
        var fy24ByUei = {};
        var nameCount = {};
        fy24contractors.concat(fy25contractors).forEach(function (c) {
            nameCount[c.name] = (nameCount[c.name] || 0) + 1;
        });
        fy24contractors.forEach(function(contractor) {
            if (contractor.uei) fy24ByUei[contractor.uei] = contractor.amount;
            fy24Map[contractor.name] = contractor.amount;
        });
        function fy24For(c) {
            var own = Object.prototype.hasOwnProperty;
            if (c.uei) return own.call(fy24ByUei, c.uei) ? fy24ByUei[c.uei] : undefined;
            if (nameCount[c.name] > 2) return undefined;
            return own.call(fy24Map, c.name) ? fy24Map[c.name] : undefined;
        }

        // Enhance FY25 contractors with comparison data
        // Both lists are a top 10, so a FY2025 contractor missing from the
        // FY2024 list is "not in the FY2024 top 10", NOT a new entrant: its
        // FY2024 amount is simply not in this summary. Flag it so the row says
        // so instead of claiming NEW (B5; matters for agencies whose only
        // contractor data is this summary).
        var enhanced = fy25contractors.map(function(contractor) {
            var fy24Match = fy24For(contractor);
            var fy24Unknown = fy24Match === undefined;
            var fy24Amount = fy24Unknown ? null : (fy24Match || 0);
            var fy25Amount = contractor.amount || 0;
            // null (not 0) for an unknown FY2024, so column sorts put it last.
            var changeAmount = fy24Unknown ? null : fy25Amount - fy24Amount;
            var changePct = fy24Unknown ? null : (fy24Amount > 0 ? ((fy25Amount - fy24Amount) / fy24Amount) * 100 : 0);

            return {
                name: contractor.name,
                fy24_amount: fy24Amount,
                fy25_amount: fy25Amount,
                change_amount: changeAmount,
                change_pct: changePct,
                id: contractor.id,
                fy24_unknown: fy24Unknown,
                // Tickets 4.5/4.5.2: carry the UEI through enrichment so the
                // contractor name still links to its recipient profile here.
                uei: contractor.uei
            };
        });

        return enhanced;
    }

    function loadContractsFy24Data() {
        if (window.contractsFy24Data) return;

        try {
            var xhr = new XMLHttpRequest();
            xhr.open('GET', '/data/usaspending_contracts_fy2024.json', false); // Synchronous
            xhr.send();
            if (xhr.status === 200) {
                window.contractsFy24Data = JSON.parse(xhr.responseText);
            }
        } catch (e) {
            console.warn('Could not load FY2024 contracts data:', e);
            window.contractsFy24Data = { agencies: {} };
        }
    }


    // ============================================================================
    // SORT HANDLER (canonical CSP-safe pattern)
    // ============================================================================
    function sortContractorsTable(agencyId, column) {
        var data = window.contractorsData && window.contractorsData[agencyId];
        if (!data) return;

        var tableId = 'contractors-table-' + agencyId;
        var table = document.getElementById(tableId);

        // Clear sort indicators + active state
        ['name', 'fy24', 'fy25', 'change_amount', 'change_pct'].forEach(function(col) {
            var indicator = document.getElementById('sort-' + col + '-' + agencyId);
            if (indicator) indicator.innerHTML = '↕';        // ↕
        });
        if (table) {
            table.querySelectorAll('th[data-sort-col]').forEach(function (th) {
                th.classList.remove('active');
            });
        }

        // Determine sort order
        var currentSort = window.currentSort || {};
        var sortKey = agencyId + '_' + column;
        var isAsc = currentSort[sortKey] !== 'asc';
        currentSort[sortKey] = isAsc ? 'asc' : 'desc';
        window.currentSort = currentSort;

        // Update active indicator
        var indicator = document.getElementById('sort-' + column + '-' + agencyId);
        if (indicator) indicator.innerHTML = isAsc ? '▲' : '▼';   // ▲ / ▼
        if (table) {
            var activeTh = table.querySelector('th[data-sort-col="' + column + '"]');
            if (activeTh) activeTh.classList.add('active');
        }

        // Sort data. Tech lead 2026-07-22: a null/unknown year amount (a FY2025-only
        // company has fy24_amount=null, a dropped company has fy25=0) must NOT
        // coerce to 0. Coercing to 0 buried FY2025-only rows at the bottom on
        // FY2024-descending (they looked absent) and floated them on ascending.
        // Instead, nulls sort to the END regardless of direction, so real values
        // always lead and unknowns trail. `numeric:true` marks year columns.
        data.sort(function(a, b) {
            var aVal, bVal, numeric = true;

            switch(column) {
                case 'name':
                    aVal = a.name.toLowerCase();
                    bVal = b.name.toLowerCase();
                    numeric = false;
                    break;
                case 'fy24':
                    aVal = a.fy24_amount;
                    bVal = b.fy24_amount;
                    break;
                case 'fy25':
                    aVal = a.fy25_amount;
                    bVal = b.fy25_amount;
                    break;
                case 'change_amount':
                    aVal = a.change_amount;
                    bVal = b.change_amount;
                    break;
                case 'change_pct':
                    aVal = a.change_pct;
                    bVal = b.change_pct;
                    break;
                default:
                    return 0;
            }

            if (!numeric) {
                return isAsc ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
            }
            // Null/undefined sorts last in BOTH directions (unknowns trail).
            var aNull = (aVal == null), bNull = (bVal == null);
            if (aNull && bNull) return 0;
            if (aNull) return 1;
            if (bNull) return -1;
            return isAsc ? aVal - bVal : bVal - aVal;
        });

        // Re-render table body via filter (handles search + amount filter)
        applyContractorFilter(agencyId);
    }

    // ============================================================================
    // SEARCH / FILTER
    // ============================================================================
    // State: window.contractorFilter[agencyId] = { query, minAmount, maxAmount }
    // Filtering is purely client-side over window.contractorsData[agencyId].
    // Triggered after sorts, on input changes, and after every render.

    function renderFilterBar(agencyId) {
        return '<div class="ledger-filterbar" id="ledger-filterbar-' + agencyId + '" data-agency="' + agencyId + '">' +
            '<div class="filter-row">' +
                '<input type="search" class="ledger-filter-input" id="filter-name-' + agencyId + '"' +
                ' placeholder="Search contractor name, PSC, location..." aria-label="Search contractors">' +
                '<select class="ledger-filter-select" id="filter-type-' + agencyId + '" aria-label="Contract type">' +
                    '<option value="">All Types</option>' +
                    '<option value="service">Services</option>' +
                    '<option value="product">Products</option>' +
                '</select>' +
                '<select class="ledger-filter-select" id="filter-fy-' + agencyId + '" aria-label="Fiscal year">' +
                    '<option value="">All Years</option>' +
                    '<option value="fy25">' + (contractorPeriod ? contractorPeriod.currentYear : 'FY25') + ' Only</option>' +
                    '<option value="fy24">' + (contractorPeriod ? contractorPeriod.previousYear : 'FY24') + ' Only</option>' +
                    '<option value="both">Both Years</option>' +
                '</select>' +
            '</div>' +
            '<div class="filter-row">' +
                '<input type="text" class="ledger-filter-amount" id="filter-min-' + agencyId + '"' +
                ' placeholder="Min ($, e.g. 10M)" aria-label="Minimum amount" inputmode="decimal">' +
                '<input type="text" class="ledger-filter-amount" id="filter-max-' + agencyId + '"' +
                ' placeholder="Max ($, e.g. 1B)" aria-label="Maximum amount" inputmode="decimal">' +
                '<button type="button" class="ledger-filter-clear" id="filter-clear-' + agencyId + '">Clear All</button>' +
            '</div>' +
        '</div>';
    }

    function parseAmountInput(raw) {
        // Accept formats: "10M", "1.5B", "500K", "1,000,000", "5e6", or plain number.
        // Returns null if empty or unparseable.
        if (raw == null) return null;
        var s = String(raw).trim().replace(/[$,\s]/g, '');
        if (s === '') return null;
        var match = s.match(/^([0-9]*\.?[0-9]+)([KkMmBbTt]?)$/);
        if (!match) {
            var n = parseFloat(s);
            return isFinite(n) ? n : null;
        }
        var num = parseFloat(match[1]);
        if (!isFinite(num)) return null;
        var suffix = match[2].toUpperCase();
        var mult = { 'K': 1e3, 'M': 1e6, 'B': 1e9, 'T': 1e12, '': 1 }[suffix];
        return num * mult;
    }

    function getContractorAmount(c) {
        // Use the most recent / largest available amount as the filter value:
        // FY25 if present, else FY24, else snapshot amount.
        if (typeof c.fy25_amount === 'number' && c.fy25_amount > 0) return c.fy25_amount;
        if (typeof c.fy24_amount === 'number' && c.fy24_amount > 0) return c.fy24_amount;
        if (typeof c.amount === 'number') return c.amount;
        return 0;
    }

    function isServiceContract(pscCode) {
        // PSC codes starting with specific letters indicate services vs products
        // Services: A, B, C, D, E, F, G, H, J, K, L, M, N, P, Q, R, S, T, U, V, W, X, Y, Z
        // Products: 1, 2, 3, 4, 5, 6, 7, 8, 9
        if (!pscCode) return false;
        var firstChar = pscCode.charAt(0).toUpperCase();
        return /[A-Z]/.test(firstChar);
    }

    function applyContractorFilter(agencyId) {
        var data = window.contractorsData && window.contractorsData[agencyId];
        if (!data) return;

        var state = (window.contractorFilter && window.contractorFilter[agencyId]) || {};
        var q = (state.query || '').trim().toLowerCase();
        var minAmt = state.minAmount;
        var maxAmt = state.maxAmount;
        var contractType = state.contractType || '';
        var fiscalYear = state.fiscalYear || '';

        var filtered = data.filter(function (c) {
            // Enhanced search: contractor name, PSC description, location
            if (q) {
                var searchText = [
                    c.name || '',
                    c.psc_description || '',
                    c.recipient_location || '',
                    c.place_of_performance || ''
                ].join(' ').toLowerCase();
                if (!searchText.includes(q)) return false;
            }

            // Amount filtering
            var amt = getContractorAmount(c);
            if (minAmt != null && amt < minAmt) return false;
            if (maxAmt != null && amt > maxAmt) return false;

            // Contract type filtering (service vs product based on PSC)
            if (contractType) {
                var psc = c.psc_code || '';
                if (contractType === 'service' && !isServiceContract(psc)) return false;
                if (contractType === 'product' && isServiceContract(psc)) return false;
            }

            // Fiscal year filtering
            if (fiscalYear) {
                if (fiscalYear === 'fy25' && (!c.fy25_amount || c.fy25_amount <= 0)) return false;
                if (fiscalYear === 'fy24' && (!c.fy24_amount || c.fy24_amount <= 0)) return false;
                if (fiscalYear === 'both' &&
                    (!c.fy25_amount || c.fy25_amount <= 0 || !c.fy24_amount || c.fy24_amount <= 0)) return false;
            }

            return true;
        });

        var tableId = 'contractors-table-' + agencyId;
        var tbody = document.getElementById(tableId + '-body');
        if (!tbody) return;

        // Pick row renderer based on whether the data carries comparison fields.
        var hasComparison = data.some(function (c) { return c.fy25_amount != null || c.fy24_amount != null || c.change_amount != null; });
        var rowFn = hasComparison ? renderLedgerRow : renderSimpleLedgerRow;

        var html = '';
        filtered.forEach(function (c) {
            html += rowFn(c);
        });

        if (filtered.length === 0) {
            var colspan = hasComparison ? 5 : 2;
            html = '<tr><td colspan="' + colspan + '" class="ledger-empty">No contractors match the current filter.</td></tr>';
        }

        tbody.innerHTML = html;

        // Update status line
        var status = document.getElementById('filter-status-' + agencyId);
        if (status) {
            if (filtered.length === data.length) {
                status.textContent = 'Showing all ' + data.length;
            } else {
                status.textContent = 'Showing ' + filtered.length + ' of ' + data.length;
            }
        }
    }

    function wireFilterBar(agencyId) {
        window.contractorFilter = window.contractorFilter || {};
        if (!window.contractorFilter[agencyId]) {
            window.contractorFilter[agencyId] = {
                query: '',
                minAmount: null,
                maxAmount: null,
                contractType: '',
                fiscalYear: ''
            };
        }
        var state = window.contractorFilter[agencyId];

        var nameEl = document.getElementById('filter-name-' + agencyId);
        var minEl = document.getElementById('filter-min-' + agencyId);
        var maxEl = document.getElementById('filter-max-' + agencyId);
        var typeEl = document.getElementById('filter-type-' + agencyId);
        var fyEl = document.getElementById('filter-fy-' + agencyId);
        var clearEl = document.getElementById('filter-clear-' + agencyId);

        // Restore prior values across re-renders (e.g. after a sort or pagination)
        if (nameEl) nameEl.value = state.query || '';
        if (minEl && state.minAmount != null) minEl.value = String(state.minAmount);
        if (maxEl && state.maxAmount != null) maxEl.value = String(state.maxAmount);
        if (typeEl) typeEl.value = state.contractType || '';
        if (fyEl) fyEl.value = state.fiscalYear || '';

        function debounce(fn, ms) {
            var t;
            return function () {
                var args = arguments, ctx = this;
                clearTimeout(t);
                t = setTimeout(function () { fn.apply(ctx, args); }, ms);
            };
        }

        var apply = debounce(function () {
            state.query = nameEl ? nameEl.value : '';
            state.minAmount = minEl ? parseAmountInput(minEl.value) : null;
            state.maxAmount = maxEl ? parseAmountInput(maxEl.value) : null;
            state.contractType = typeEl ? typeEl.value : '';
            state.fiscalYear = fyEl ? fyEl.value : '';
            applyContractorFilter(agencyId);
        }, 150);

        if (nameEl) nameEl.addEventListener('input', apply);
        if (minEl) minEl.addEventListener('input', apply);
        if (maxEl) maxEl.addEventListener('input', apply);
        if (typeEl) typeEl.addEventListener('change', apply);
        if (fyEl) fyEl.addEventListener('change', apply);

        if (clearEl) {
            clearEl.addEventListener('click', function () {
                state.query = '';
                state.minAmount = null;
                state.maxAmount = null;
                state.contractType = '';
                state.fiscalYear = '';
                if (nameEl) nameEl.value = '';
                if (minEl) minEl.value = '';
                if (maxEl) maxEl.value = '';
                if (typeEl) typeEl.value = '';
                if (fyEl) fyEl.value = '';
                applyContractorFilter(agencyId);
            });
        }
    }

    function wireUnlimitedFilterBar(agencyId, totalRows) {
        var nameEl = document.getElementById('ufilter-name-' + agencyId);
        var minEl = document.getElementById('ufilter-min-' + agencyId);
        var maxEl = document.getElementById('ufilter-max-' + agencyId);
        var clearEl = document.getElementById('ufilter-clear-' + agencyId);
        var statusEl = document.getElementById('ufilter-status-' + agencyId);
        var tbody = document.getElementById('unlimited-tbody-' + agencyId);
        if (!tbody) return;

        var rows = Array.prototype.slice.call(tbody.querySelectorAll('tr'));

        function debounce(fn, ms) {
            var t;
            return function () {
                var args = arguments, ctx = this;
                clearTimeout(t);
                t = setTimeout(function () { fn.apply(ctx, args); }, ms);
            };
        }

        var apply = debounce(function () {
            var q = nameEl ? nameEl.value.trim().toLowerCase() : '';
            var minAmt = minEl ? parseAmountInput(minEl.value) : null;
            var maxAmt = maxEl ? parseAmountInput(maxEl.value) : null;
            var visible = 0;
            rows.forEach(function (row) {
                var name = row.getAttribute('data-name') || '';
                var amt = parseFloat(row.getAttribute('data-amount') || '0');
                var ok = true;
                if (q && name.indexOf(q) === -1) ok = false;
                if (ok && minAmt != null && amt < minAmt) ok = false;
                if (ok && maxAmt != null && amt > maxAmt) ok = false;
                row.style.display = ok ? '' : 'none';
                if (ok) visible++;
            });
            if (statusEl) {
                statusEl.textContent = visible === totalRows ?
                    'Showing all ' + totalRows :
                    'Showing ' + visible + ' of ' + totalRows;
            }
        }, 150);

        if (nameEl) nameEl.addEventListener('input', apply);
        if (minEl) minEl.addEventListener('input', apply);
        if (maxEl) maxEl.addEventListener('input', apply);

        if (clearEl) {
            clearEl.addEventListener('click', function () {
                if (nameEl) nameEl.value = '';
                if (minEl) minEl.value = '';
                if (maxEl) maxEl.value = '';
                rows.forEach(function (row) { row.style.display = ''; });
                if (statusEl) statusEl.textContent = 'Showing all ' + totalRows;
            });
        }
    }

    // --- FY2024 vs FY2025 comparison views ---


    // ============================================================================
    // CHANGE-VIEW CHARTS
    // ============================================================================
    function renderCategoryChangesChart(agencyId) {
        // SME.1: the FY2024-vs-FY2025 category changes are built from PSC files
        // only; in the NAICS view show the FY2025 snapshot rather than a chart
        // whose dimension contradicts the toggle.
        if (categoryDim === 'naics') { renderCategoryChart(agencyId); return; }
        var canvas = document.getElementById('contract-categories-chart');
        if (!canvas || typeof Chart === 'undefined') return;

        var agency = changesData && changesData.agencies && changesData.agencies[agencyId];
        if (!agency || !agency.category_changes) {
            renderCategoryChart(agencyId);
            return;
        }

        var changes = agency.category_changes.slice(0, 10);
        var labels = changes.map(function (c) { return categoryAxisLabel(c.name, 48); });
        var deltas = changes.map(function (c) { return c.change; });
        var colors = changes.map(function (c) {
            return c.change >= 0 ? '#059669' : '#dc2626';
        });

        if (categoryChart) categoryChart.destroy();

        categoryChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    data: deltas,
                    backgroundColor: colors,
                    borderWidth: 0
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
                            title: function (items) {
                                var idx = items[0].dataIndex;
                                return cleanCategoryName(changes[idx].name);
                            },
                            label: function (ctx) {
                                var item = changes[ctx.dataIndex];
                                var sign = item.change >= 0 ? '+' : '';
                                return sign + formatAmount(item.change) + ' (' + sign + item.pct + '%)';
                            },
                            afterLabel: function (ctx) {
                                var item = changes[ctx.dataIndex];
                                return 'FY2024: ' + formatAmount(item.fy2024) + '  FY2025: ' + formatAmount(item.fy2025);
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: {
                            font: { size: 10 },
                            callback: function (v) {
                                var sign = v >= 0 ? '+' : '';
                                return sign + formatAmount(v);
                            }
                        },
                        title: { display: true, text: 'Change in contract value (FY2024 to FY2025)', font: { size: 11 } }
                    },
                    y: {
                        ticks: { font: { size: 10 } }
                    }
                }
            }
        });

        var card = canvas.closest('div[style*="background"]');
        if (card) {
            var h4 = card.querySelector('h4');
            if (h4) h4.textContent = 'Contract Value Changes by Category';
        }
    }

    function renderSubagencyChangesChart(agencyId) {
        var canvas = document.getElementById('subagency-spending-chart');
        if (!canvas || typeof Chart === 'undefined') return;

        var agency = changesData && changesData.agencies && changesData.agencies[agencyId];
        if (!agency || !agency.subagency_changes) {
            renderSubagencyChart(agencyId);
            return;
        }

        var changes = agency.subagency_changes.slice(0, 15);
        var labels = changes.map(function (c) { return truncate(c.name, 40); });
        var deltas = changes.map(function (c) { return c.change; });
        var colors = changes.map(function (c) {
            return c.change >= 0 ? '#059669' : '#dc2626';
        });

        if (subagencyChart) subagencyChart.destroy();

        subagencyChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    data: deltas,
                    backgroundColor: colors,
                    borderWidth: 0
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
                            title: function (items) {
                                return changes[items[0].dataIndex].name;
                            },
                            label: function (ctx) {
                                var item = changes[ctx.dataIndex];
                                var sign = item.change >= 0 ? '+' : '';
                                return sign + formatAmount(item.change) + ' (' + sign + item.pct + '%)';
                            },
                            afterLabel: function (ctx) {
                                var item = changes[ctx.dataIndex];
                                return 'FY2024: ' + formatAmount(item.fy2024) + '  FY2025: ' + formatAmount(item.fy2025);
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: {
                            font: { size: 10 },
                            callback: function (v) {
                                var sign = v >= 0 ? '+' : '';
                                return sign + formatAmount(v);
                            }
                        },
                        title: { display: true, text: 'Change in contract value (FY2024 to FY2025)', font: { size: 11 } }
                    },
                    y: {
                        ticks: { font: { size: 10 } }
                    }
                }
            }
        });

        var card = canvas.closest('div[style*="background"]');
        if (card) {
            var h4 = card.querySelector('h4');
            if (h4) h4.textContent = 'Contract Value Changes by Subagency';
        }
    }


    // ============================================================================
    // CHANGE-VIEW TABLE
    // ============================================================================
    // Contract totals can be negative when money taken back exceeds new money.
    function formatContractAmount(amount) {
        var text = '$' + Math.abs(amount).toLocaleString(undefined, { maximumFractionDigits: 0 });
        return amount < 0 ? '-' + text : text;
    }

    // Which change to show for a row. Only a later-year amount of exactly zero
    // counts as dropped; a negative one is a real amount.
    function contractChangeKind(fy24Known, fy24, fy25) {
        if (!fy24Known && fy25 !== 0) return 'unknown';
        if (fy25 === 0 && fy24 > 0) return 'dropped';
        return 'amount';
    }

    function renderContractorsChangesTable(agencyId) {
        var container = document.getElementById('top-contractors-container');
        if (!container) return;

        var agency = changesData && changesData.agencies && changesData.agencies[agencyId];
        if (!agency || !agency.contractor_changes || agency.contractor_changes.length === 0) {
            renderContractorsTable(agencyId);
            return;
        }

        var contractors = agency.contractor_changes.slice(0, 15);

        var html = '<div style="background: white; border-radius: 8px; padding: 16px;">' +
            '<h4 style="font-size: 14px; font-weight: 600; color: #374151; margin-bottom: 12px;">Contractor Spending Changes - ' +
            escapeHtml(AGENCY_NAMES[agencyId] || agencyId) + '</h4>' +
            '<table style="width: 100%; border-collapse: collapse; font-size: 13px;">' +
            '<thead><tr style="border-bottom: 2px solid #e5e7eb;">' +
            '<th style="text-align: left; padding: 8px 12px; color: #6b7280; font-weight: 600;">#</th>' +
            '<th style="text-align: left; padding: 8px 12px; color: #6b7280; font-weight: 600;">Contractor</th>' +
            '<th style="text-align: right; padding: 8px 12px; color: #6b7280; font-weight: 600;">FY2024</th>' +
            '<th style="text-align: right; padding: 8px 12px; color: #6b7280; font-weight: 600;">FY2025</th>' +
            '<th style="text-align: right; padding: 8px 12px; color: #6b7280; font-weight: 600;">Change</th>' +
            '</tr></thead><tbody>';

        contractors.forEach(function (c, i) {
            var bg = i % 2 === 0 ? '#f9fafb' : 'white';
            var changeColor = c.change >= 0 ? '#059669' : '#dc2626';
            var sign = c.change >= 0 ? '+' : '';
            var arrow = c.change > 0 ? '\u25B2' : (c.change < 0 ? '\u25BC' : '');
            html += '<tr style="border-bottom: 1px solid #f3f4f6; background: ' + bg + ';">' +
                '<td style="padding: 8px 12px; color: #9ca3af;">' + (i + 1) + '</td>' +
                '<td style="padding: 8px 12px; color: #1f2937;">' + escapeHtml(c.name) + '</td>' +
                '<td style="padding: 8px 12px; text-align: right; color: #6b7280;">' + formatAmount(c.fy2024) + '</td>' +
                '<td style="padding: 8px 12px; text-align: right; color: #1e3a5f;">' + formatAmount(c.fy2025) + '</td>' +
                '<td style="padding: 8px 12px; text-align: right; font-weight: 500; color: ' + changeColor + ';">' +
                arrow + ' ' + sign + formatAmount(c.change) + ' (' + sign + c.pct + '%)</td>' +
                '</tr>';
        });

        html += '</tbody></table></div>';
        container.innerHTML = html;
    }


    // ============================================================================
    // UNLIMITED CONTRACTOR DATA LOADING
    // ============================================================================

    // Load unlimited contractor data from the local data/contractors/ JSON files
    // Progressive loading states
    var LoadingStates = {
        FAST_PREVIEW: 'fast_preview',    // Top-N loaded
        EXPANDING: 'expanding',          // Loading unlimited
        FULL: 'full',                   // All data ready
        ERROR: 'error'                  // Fallback to preview
    };

    var contractorLoadingState = {};  // Track state per agency

    async function loadProgressiveContractorData(agencyId) {
        /**
         * Progressive loading pattern:
         * 1. Load fast preview (top-N) for instant display
         * 2. Show preview with loading indicator
         * 3. Load unlimited data in background
         * 4. Merge and update display progressively
         */

        // Phase 1: Fast preview load (< 200ms)
        try {
            var previewData = await loadContractorPreview(agencyId);
            if (previewData && previewData.contractors.length > 0) {
                contractorLoadingState[agencyId] = LoadingStates.FAST_PREVIEW;
                console.log(`Fast preview: ${previewData.contractors.length} contractors for ${agencyId}`);

                // Show preview immediately
                showProgressiveContractorsTable(agencyId, previewData, LoadingStates.FAST_PREVIEW);

                // Phase 2: Background unlimited load
                setTimeout(async () => {
                    try {
                        contractorLoadingState[agencyId] = LoadingStates.EXPANDING;
                        updateLoadingState(agencyId, LoadingStates.EXPANDING);

                        // Load the FY2025 unlimited data and the FY2024 unlimited
                        // data in parallel, then merge by contractor name so the
                        // rendered table can show year-over-year change.
                        var [fullData, fy24list] = await Promise.all([
                            loadUnlimitedContractorData(agencyId),
                            loadUnlimitedFy24Contractors(agencyId)
                        ]);
                        if (fullData && fullData.contractors.length > previewData.contractors.length) {
                            contractorLoadingState[agencyId] = LoadingStates.FULL;
                            console.log(`Full data: ${fullData.contractors.length} contractors for ${agencyId}; FY24 rows: ${fy24list.length}`);

                            if (fy24list.length > 0) {
                                fullData.contractors = mergeContractorYears(fullData.contractors, fy24list);
                                fullData.totalResults = fullData.contractors.length;
                                fullData.hasComparison = true;
                            }

                            // Store data for pagination
                            window.unlimitedContractorData = window.unlimitedContractorData || {};
                            window.unlimitedContractorData[agencyId] = fullData;

                            showProgressiveContractorsTable(agencyId, fullData, LoadingStates.FULL);
                        } else {
                            // Preview was already complete
                            contractorLoadingState[agencyId] = LoadingStates.FULL;
                            updateLoadingState(agencyId, LoadingStates.FULL);
                        }
                    } catch (error) {
                        console.warn('Background unlimited load failed, keeping preview:', error);
                        contractorLoadingState[agencyId] = LoadingStates.ERROR;
                        updateLoadingState(agencyId, LoadingStates.ERROR);
                    }
                }, 100); // Small delay to avoid blocking UI

                return previewData;
            }
        } catch (previewError) {
            console.debug('Preview load failed, trying unlimited directly:', previewError);
        }

        // Fallback: Load unlimited data directly if preview fails
        try {
            contractorLoadingState[agencyId] = LoadingStates.EXPANDING;
            var fullData = await loadUnlimitedContractorData(agencyId);
            contractorLoadingState[agencyId] = LoadingStates.FULL;

            // NEXT 102: this path used to return without rendering, and the
            // caller (renderContractorsTable) treats a non-empty result as
            // "already drawn", so an agency with a missing or empty preview
            // file (USAID's has contractors: []) stayed on "Loading
            // contractors..." forever. Merge FY2024 and render here, as the
            // preview path does.
            var fy24rows = await loadUnlimitedFy24Contractors(agencyId);
            if (fy24rows.length > 0) {
                fullData.contractors = mergeContractorYears(fullData.contractors, fy24rows);
                fullData.totalResults = fullData.contractors.length;
                fullData.hasComparison = true;
            }

            // Store data for pagination
            window.unlimitedContractorData = window.unlimitedContractorData || {};
            window.unlimitedContractorData[agencyId] = fullData;

            showProgressiveContractorsTable(agencyId, fullData, LoadingStates.FULL);
            return fullData;
        } catch (error) {
            contractorLoadingState[agencyId] = LoadingStates.ERROR;
            throw error;
        }
    }

    async function loadOctJunFile(agencyId, year) {
        var res = await fetch(dedupUrl(`data/contractors/${agencyId}_contractors_fy${year}_oct_jun.json`));
        if (!res.ok) return null;
        var data = await res.json();
        return Array.isArray(data.contractors) && data.period ? data : null;
    }

    async function loadOctJunPair(agencyId) {
        try {
            var files = await Promise.all([loadOctJunFile(agencyId, 2026), loadOctJunFile(agencyId, 2025)]);
            return files[0] && files[1] ? { current: files[0], previous: files[1] } : null;
        } catch (e) {
            console.debug(`No October to June files for ${agencyId}:`, e.message);
            return null;
        }
    }

    function showOctJunPair(agencyId, pair) {
        contractorPeriod = {
            currentYear: 'FY' + pair.current.fiscal_year,
            previousYear: 'FY' + pair.previous.fiscal_year,
            months: pair.current.period.label,
            currentStart: pair.current.period.start_date,
            currentEnd: pair.current.period.end_date,
            previousStart: pair.previous.period.start_date,
            previousEnd: pair.previous.period.end_date,
            previousRows: pair.previous.contractors.length
        };
        var data = pair.current;
        data.contractors = mergeContractorYears(data.contractors, pair.previous.contractors);
        data.totalResults = data.contractors.length;
        data.hasComparison = true;
        window.unlimitedContractorData = window.unlimitedContractorData || {};
        window.unlimitedContractorData[agencyId] = data;
        contractorLoadingState[agencyId] = LoadingStates.FULL;
        updateSectionTitle();
        updatePeriodNote();
        showProgressiveContractorsTable(agencyId, data, LoadingStates.FULL);
    }

    async function loadContractorPreview(agencyId) {
        var previewFilename = `${agencyId}_contractors_preview.json`;
        var previewUrl = `data/contractors_preview/${previewFilename}`;

        try {
            var response = await fetch(previewUrl);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }

            var data = await response.json();
            if (!data.contractors || !Array.isArray(data.contractors)) {
                throw new Error('Invalid preview data format');
            }

            return data;
        } catch (error) {
            console.debug(`Preview not available for ${agencyId}:`, error.message);
            throw error;
        }
    }

    async function loadUnlimitedContractorData(agencyId) {
        var filename = `${agencyId}_contractors_fy2025.json`;

        // Load from data/contractors/ (full dataset first, then smaller fallback).
        var fullDatasetFilename = filename.replace('.json', '_full.json');
        var tscSrcFullUrl = dedupUrl(`data/contractors/${fullDatasetFilename}`);

        // Try full dataset first
        try {
            var fullResponse = await fetch(tscSrcFullUrl);
            if (fullResponse.ok) {
                var fullData = await fullResponse.json();
                if (fullData.contractors && Array.isArray(fullData.contractors)) {
                    console.log(`Loaded ${fullData.contractors.length} contractors from this repository full dataset for ${agencyId}`);
                    return fullData;
                }
            }
        } catch (fullError) {
            console.debug(`Full dataset not available for ${agencyId}, trying fallback:`, fullError.message);
        }

        // Fallback to smaller dataset
        var tscSrcUrl = dedupUrl(`data/contractors/${filename}`);
        try {
            var response = await fetch(tscSrcUrl);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }

            var data = await response.json();

            // Validate data structure
            if (!data.contractors || !Array.isArray(data.contractors)) {
                throw new Error('Invalid contractor data format');
            }

            // Warning: This is limited data, not unlimited
            console.warn(`FALLBACK: Loaded only ${data.contractors.length} contractors from this repository for ${agencyId} (LIMITED DATASET)`);
            data.isLimitedFallback = true; // Flag to prevent "UNLIMITED DATA" display
            return data;

        } catch (error) {
            console.warn(`Failed to load contractor data for ${agencyId} from both sources:`, error);
            throw error;
        }
    }

    /**
     * Load FY2024 contractor data for an agency from the unlimited
     * data/contractors/<agency>_contractors_fy2024.json file. Returns the
     * raw contractors array, or [] on any failure (FY2024 file is optional;
     * missing it just means no comparison column).
     */
    async function loadUnlimitedFy24Contractors(agencyId) {
        var url = dedupUrl(`data/contractors/${agencyId}_contractors_fy2024.json`);
        try {
            var res = await fetch(url);
            if (!res.ok) return [];
            var d = await res.json();
            if (Array.isArray(d.contractors)) return d.contractors;
            return [];
        } catch (e) {
            console.debug(`No FY2024 unlimited file for ${agencyId}:`, e.message);
            return [];
        }
    }

    /**
     * Merge FY2024 contractors into FY2025 contractor records by name.
     *
     * The FY2024 source file is truncated to the top-2000 contractors
     * per agency. So if a contractor is in the FY24 map, we know their
     * FY24 amount; if not, we DO NOT know whether they had FY24 spend
     * below the truncation cutoff. The merged record carries an
     * fy24_known flag distinguishing these cases:
     *   fy24_known: true  → contractor was in our FY24 top-2000 sample
     *   fy24_known: false → contractor was not in our sample (FY24
     *                       amount unknown; could be 0 or some
     *                       sub-cap value)
     *
     * We do NOT compute change_amount / change_pct when fy24 is
     * unknown — those would be fabricated. The renderer uses
     * fy24_known to label such rows "FY24 unknown" rather than "NEW".
     *
     * Contractors in FY24 but not FY25 are appended with fy25=0;
     * those are genuine drops because the FY24 cap means we know
     * they were in the top-2000, and they have no FY25 record at all.
     */
    function mergeContractorYears(fy25contractors, fy24contractors) {
        // DER.7 follow-up: pair the years by UEI FIRST, exact name second.
        // Name-only pairing missed thousands of rows to name variants (the
        // scatter build measured DHS at 7,678 unpaired FY25 rows); with
        // entity keys in both files, a renamed contractor still pairs.
        var fy24ByUei = {};
        var fy24Map = {};
        fy24contractors.forEach(function (c) {
            if (!c) return;
            if (c.uei && !(c.uei in fy24ByUei)) fy24ByUei[c.uei] = c;
            if (c.name && !(c.name in fy24Map)) fy24Map[c.name] = c;
        });

        var matched24 = {};
        function matchKey(m) { return m.uei || 'name:' + m.name; }

        var merged = fy25contractors.map(function (c) {
            var m = (c.uei && fy24ByUei[c.uei]) || fy24Map[c.name] || null;
            var fy24Known = m !== null;
            // For unknown rows we set fy24_amount: null (not 0) so any
            // future code that aggregates fy24_amount across rows can
            // distinguish "unknown" from "exactly zero". The renderer
            // keys off fy24_known, not fy24_amount, to choose the
            // "FY24 unknown" cell.
            var fy24 = fy24Known ? (m.amount || 0) : null;
            var fy25 = c.amount || 0;
            if (m) matched24[matchKey(m)] = true;
            return {
                name: c.name,
                uei: c.uei || (m && m.uei) || null, // 4.5/4.5.2: keep the entity key
                // PM.21 (2026-07-22): carry masks_children (and recipient_id)
                // through the merge. This whitelist object dropped them, so the
                // rollup pill (contractorLink reads c.masks_children) never fired
                // on the /spending table even though the dedup2 source rows had it.
                masks_children: c.masks_children || (m && m.masks_children) || 0,
                recipient_id: c.recipient_id || (m && m.recipient_id) || null,
                fy24_known: fy24Known,
                fy24_amount: fy24,
                fy25_amount: fy25,
                change_amount: fy24Known ? (fy25 - fy24) : null,
                change_pct: fy24Known && fy24 > 0 ? ((fy25 - fy24) / fy24) * 100 : null,
                amount: fy25 // back-compat: existing renderers/sort code reads .amount
            };
        });

        // Contractors in our FY24 top-2000 sample but not in FY25 are real drops.
        fy24contractors.forEach(function (c) {
            if (c && c.name && !matched24[matchKey(c)]) {
                var fy24amt = c.amount || 0;
                merged.push({
                    name: c.name,
                    uei: c.uei, // 4.5/4.5.2: keep the entity key for the profile link
                    masks_children: c.masks_children || 0, // PM.21: carry the rollup flag (pill)
                    recipient_id: c.recipient_id || null,
                    fy24_known: true,
                    fy24_amount: fy24amt,
                    fy25_amount: 0,
                    change_amount: -fy24amt,
                    // x went from fy24amt > 0 to 0, so % change is exactly -100.
                    change_pct: fy24amt > 0 ? -100 : null,
                    amount: 0
                });
            }
        });

        return merged;
    }

    // Ticket 4.4.4 for the progressive/unlimited table: the sortable-header
    // work originally verified on renderLive/StaticContractorsTable never
    // reached this render path, which is the one /spending actually shows.
    // unlimitedTableData keeps the full (unpaginated) list per agency so a
    // header click can sort the whole dataset, not just the visible page.
    var unlimitedTableData = {};
    var unlimitedSort = {};

    function sortUnlimitedContractors(agencyId, col) {
        var data = unlimitedTableData[agencyId];
        if (!data || !data.contractors) return;
        var prev = unlimitedSort[agencyId];
        var dir;
        if (prev && prev.col === col) {
            dir = prev.dir === 'desc' ? 'asc' : 'desc';
        } else {
            dir = (col === 'name') ? 'asc' : 'desc';
        }
        unlimitedSort[agencyId] = { col: col, dir: dir };

        // Signed values, never Math.abs (4.4.4 verbatim: "columns sort by
        // number, not by absolute value"). null = not sortable for this row
        // (FY24 unknown, no change computable); those rows always sink to
        // the bottom so honest unknowns never masquerade as extremes.
        function sortKey(c) {
            switch (col) {
                case 'name': return (c.name || '').toLowerCase();
                case 'fy24': return c.fy24_known === true ? (c.fy24_amount || 0) : null;
                case 'fy25': return (c.fy25_amount != null) ? c.fy25_amount : null;
                case 'change_amount': return (c.fy24_known === true && c.change_amount != null) ? c.change_amount : null;
                case 'change_pct': return (c.change_pct != null) ? c.change_pct : null;
                case 'amount': return (c.amount != null) ? c.amount : null;
                default: return null;
            }
        }
        var mul = dir === 'asc' ? 1 : -1;
        data.contractors.sort(function (a, b) {
            var ka = sortKey(a), kb = sortKey(b);
            if (ka == null && kb == null) return 0;
            if (ka == null) return 1;
            if (kb == null) return -1;
            if (ka < kb) return -1 * mul;
            if (ka > kb) return 1 * mul;
            return 0;
        });
        currentPagination.page = 1;
        var paginated = applyClientSidePagination(data.contractors);
        renderUnlimitedContractorsTable(agencyId, paginated.contractors, paginated.pagination);
    }

    function showProgressiveContractorsTable(agencyId, data, loadingState) {
        /**
         * Display contractor table with progressive loading indicators
         */
        // Stale-render guard (PM caught the symptom 2026-07-20: "when I
        // switch agency shouldn't the table switch?"). The background
        // full-dataset load completes seconds after the preview; if the
        // viewer switched agencies in that window, the old agency's
        // completion callback would repaint the shared container with the
        // OLD table. Drop any render for an agency that is no longer
        // selected; its data stays cached for when they switch back.
        if (currentAgency && agencyId !== currentAgency) {
            unlimitedTableData[agencyId] = data;
            return;
        }
        // A whole-year load finishing late must not repaint a table whose
        // headers now say October to June.
        if (contractorPeriod && !data.period) return;
        unlimitedTableData[agencyId] = data;
        // Apply client-side pagination to current data
        var paginatedData = applyClientSidePagination(data.contractors);

        // Render the table with current data
        renderUnlimitedContractorsTable(agencyId, paginatedData.contractors, paginatedData.pagination);

        // Add loading state indicators
        updateLoadingState(agencyId, loadingState);
    }

    function updateLoadingState(agencyId, loadingState) {
        var container = document.getElementById('contractors-container-' + agencyId);
        if (!container) return;

        // Remove existing state indicators
        var existingIndicator = container.querySelector('.loading-state-indicator');
        if (existingIndicator) {
            existingIndicator.remove();
        }

        // Add new state indicator based on loading state
        var indicator = document.createElement('div');
        indicator.className = 'loading-state-indicator';
        indicator.style.cssText = 'margin: 8px 0; padding: 8px 12px; border-radius: 4px; font-size: 13px; font-weight: 500;';

        switch (loadingState) {
            case LoadingStates.FAST_PREVIEW:
                var data = window.contractorsData && window.contractorsData[agencyId];
                var previewCount = data ? data.contractors.length : 0;
                var totalAvailable = data && data.total_available ? data.total_available : previewCount;

                indicator.style.backgroundColor = '#f3f4f6';
                indicator.style.color = '#374151';
                indicator.innerHTML = '⚡ ' +
                    (totalAvailable > previewCount
                        ? `Showing top ${previewCount} of ${totalAvailable} contractors (loading full dataset...)`
                        : `All ${previewCount} contractors loaded`);
                break;

            case LoadingStates.EXPANDING:
                indicator.style.backgroundColor = '#eff6ff';
                indicator.style.color = '#1d4ed8';
                indicator.innerHTML = '🔄 Loading full contractor dataset...';
                break;

            case LoadingStates.FULL:
                var fullData = window.contractorsData && window.contractorsData[agencyId];
                var fullCount = fullData ? fullData.contractors.length : 0;

                indicator.style.backgroundColor = '#f0fdf4';
                indicator.style.color = '#166534';
                indicator.innerHTML = '✅ All ' + fullCount + ' contractors loaded' +
                    (fullCount > 50 ? ' • Search and filtering enabled' : '');

                // Auto-hide after 3 seconds
                setTimeout(() => {
                    if (indicator.parentNode) {
                        indicator.style.transition = 'opacity 0.5s';
                        indicator.style.opacity = '0';
                        setTimeout(() => {
                            if (indicator.parentNode) {
                                indicator.remove();
                            }
                        }, 500);
                    }
                }, 3000);
                break;

            case LoadingStates.ERROR:
                indicator.style.backgroundColor = '#fef2f2';
                indicator.style.color = '#dc2626';
                indicator.innerHTML = '⚠️ Using preview data (full dataset unavailable)';
                break;
        }

        // Insert indicator after table header but before table content
        var table = container.querySelector('table');
        if (table && table.parentNode) {
            table.parentNode.insertBefore(indicator, table);
        }
    }

    // Apply client-side pagination to contractor data
    function applyClientSidePagination(contractors) {
        var limit = currentPagination.limit;
        var page = currentPagination.page;

        // If limit is -1, show all
        if (limit === -1) {
            currentPagination.totalResults = contractors.length;
            currentPagination.hasMore = false;
            return {
                contractors: contractors,
                pagination: {
                    page: 1,
                    limit: -1,
                    totalResults: contractors.length,
                    hasMore: false
                }
            };
        }

        // Calculate pagination
        var startIndex = (page - 1) * limit;
        var endIndex = startIndex + limit;
        var paginatedContractors = contractors.slice(startIndex, endIndex);

        currentPagination.totalResults = contractors.length;
        currentPagination.hasMore = endIndex < contractors.length;

        return {
            contractors: paginatedContractors,
            pagination: {
                page: page,
                limit: limit,
                totalResults: contractors.length,
                hasMore: currentPagination.hasMore
            }
        };
    }

    // Render unlimited contractor data with pagination
    function renderUnlimitedContractorsTable(agencyId, contractors, pagination) {
        var container = document.getElementById('top-contractors-container');
        if (!container) return;

        // 4.5/4.5.2 for the progressive table (the one /spending actually
        // renders): contractor names link to their USASpending recipient
        // profile via the UEI->id map. If the map has not loaded yet, render
        // now (contractorLink falls back to an exact-UEI search link) and
        // repaint once so search links upgrade to profile links in place.
        if (recipientByUei === null && !recipientLoading) {
            loadRecipients().then(function () {
                renderUnlimitedContractorsTable(agencyId, contractors, pagination);
            });
        }

        var agencyName = AGENCY_NAMES[agencyId] || agencyId;

        // Build pagination header
        var totalResults = pagination.totalResults;
        var showingStart = (pagination.page - 1) * pagination.limit + 1;
        var showingEnd = Math.min(pagination.page * pagination.limit, totalResults);

        var headerHtml = '';
        // Show unlimited format when we have all contractors loaded
        if (pagination.limit === -1 || showingEnd >= totalResults) {
            // Only show "UNLIMITED DATA" if we actually have a significant amount (> 1000 contractors)
            // AND it's not from a limited fallback dataset
            var isLimitedFallback = window.unlimitedContractorData &&
                                   window.unlimitedContractorData[agencyId] &&
                                   window.unlimitedContractorData[agencyId].isLimitedFallback;
            var unlimitedBadge = (totalResults > 1000 && !isLimitedFallback) ?
                '<span style="color: #059669; font-weight: 500; margin-left: 8px;">● UNLIMITED DATA</span>' : '';
            headerHtml = `<div style="margin-bottom: 16px; font-size: 14px; color: #6b7280;">
                All ${totalResults} contractors loaded for ${agencyName}
                ${unlimitedBadge}
            </div>`;
        } else {
            headerHtml = `<div style="margin-bottom: 16px; font-size: 14px; color: #6b7280;">
                Showing ${showingStart}-${showingEnd} of ${totalResults} contractors for ${agencyName}
            </div>`;
        }

        // Build pagination controls
        var paginationHtml = '';
        if (pagination.limit !== -1 && totalResults > pagination.limit) {
            paginationHtml = buildPaginationControls(agencyId, pagination);
        }

        // Filter bar (minimal: search + min/max amount, scoped to unlimited path)
        var filterId = 'unlimited-filter-' + agencyId;
        var filterHtml = '<div class="ledger-filterbar" id="' + filterId + '" data-agency="' + agencyId + '">' +
            '<input type="search" class="ledger-filter-input" id="ufilter-name-' + agencyId + '"' +
            ' placeholder="Search by contractor name..." aria-label="Search contractors by name">' +
            '<input type="text" class="ledger-filter-amount" id="ufilter-min-' + agencyId + '"' +
            ' placeholder="Min ($, e.g. 10M)" aria-label="Minimum amount" inputmode="decimal">' +
            '<input type="text" class="ledger-filter-amount" id="ufilter-max-' + agencyId + '"' +
            ' placeholder="Max ($, e.g. 1B)" aria-label="Maximum amount" inputmode="decimal">' +
            '<button type="button" class="ledger-filter-clear" id="ufilter-clear-' + agencyId + '">Clear</button>' +
            '<span class="ledger-filter-status" id="ufilter-status-' + agencyId + '"></span>' +
            '</div>';

        // Detect whether the data has FY24-vs-FY25 comparison fields
        var hasComparison = contractors.length > 0 && (
            'fy24_amount' in contractors[0] || 'fy25_amount' in contractors[0]
        );

        // Build table header. With comparison data we show 5 columns;
        // without it we keep the legacy single-amount layout but with the
        // correct year label (FY2025 from the underlying unlimited file).
        // Every data column is click-sortable (ticket 4.4.4).
        var sortState = unlimitedSort[agencyId] || null;
        function sortableTh(col, label, align) {
            var arrow = '↕';
            var aria = 'none';
            if (sortState && sortState.col === col) {
                arrow = sortState.dir === 'asc' ? '▲' : '▼';
                aria = sortState.dir === 'asc' ? 'ascending' : 'descending';
            }
            return '<th data-usort="' + col + '" aria-sort="' + aria + '" tabindex="0" role="columnheader"' +
                ' title="Click to sort; click again to reverse"' +
                ' style="padding: 12px; text-align: ' + align + '; font-weight: 600; color: #1f2937; cursor: pointer; user-select: none;">' +
                label + ' <span aria-hidden="true" style="font-size: 10px; color: #6b7280;">' + arrow + '</span></th>';
        }
        var tableHtml = '<div style="overflow-x: auto;"><table style="width: 100%; border-collapse: collapse;" id="unlimited-table-' + agencyId + '">' +
            '<thead><tr style="background: #f3f4f6;">' +
            '<th style="padding: 12px; text-align: left; font-weight: 600; color: #1f2937;">#</th>' +
            sortableTh('name', 'Contractor Name', 'left');
        if (hasComparison) {
            tableHtml +=
                sortableTh('fy24', contractorPeriod ? contractorPeriod.previousYear + ' ' + contractorPeriod.months : 'FY2024', 'right') +
                sortableTh('fy25', contractorPeriod ? contractorPeriod.currentYear + ' ' + contractorPeriod.months : 'FY2025', 'right') +
                sortableTh('change_amount', 'Change ($)', 'right') +
                sortableTh('change_pct', 'Change (%)', 'right');
        } else {
            tableHtml += sortableTh('amount', 'FY2025', 'right');
        }
        tableHtml += '</tr></thead><tbody id="unlimited-tbody-' + agencyId + '">';

        contractors.forEach(function (contractor, i) {
            var rowIndex = (pagination.page - 1) * pagination.limit + i + 1;
            var bg = i % 2 === 0 ? '#f9fafb' : 'white';
            // For amount-filtering, prefer FY25 when present; fallback to .amount.
            var dataAmount = (contractor.fy25_amount != null) ? contractor.fy25_amount : (contractor.amount || 0);

            tableHtml += '<tr data-name="' + escapeHtml((contractor.name || '').toLowerCase()) + '" data-amount="' + dataAmount + '" style="border-bottom: 1px solid #f3f4f6; background: ' + bg + ';">' +
                '<td style="padding: 12px; color: #9ca3af; font-weight: 500;">' + rowIndex + '</td>' +
                '<td style="padding: 12px; color: #1f2937;">' + contractorLink(contractor) + '</td>';

            if (hasComparison) {
                var fy24 = contractor.fy24_amount || 0;
                var fy25 = contractor.fy25_amount || 0;
                var chg = contractor.change_amount;
                var chgPct = contractor.change_pct;
                // fy24_known distinguishes "we don't have FY24 data for this row"
                // from "FY24 was zero." See mergeContractorYears() — the FY24 file
                // is truncated to top-2000 per agency, so absence is not the same
                // as "new contractor." We label the absence "FY24 unknown" rather
                // than "NEW" to avoid fabricating novelty.
                var fy24Known = contractor.fy24_known === true;
                var fy24Cell = fy24Known ? formatContractAmount(fy24)
                                          : '<span style="color:#9ca3af;" title="' + (contractorPeriod
                                              ? 'Not among the ' + contractorPeriod.previousRows.toLocaleString() + ' largest contractors kept for ' + contractorPeriod.previousYear + ' ' + contractorPeriod.months + '; we cannot confirm its amount.'
                                              : 'Not in FY24 top-2000 sample; we cannot confirm whether this contractor existed in FY24.') +
                                              '">' + (contractorPeriod ? contractorPeriod.previousYear : 'FY24') + ' unknown</span>';
                var fy25Cell = fy25 !== 0 ? formatContractAmount(fy25) : '<span style="color:#9ca3af;">—</span>';
                // Color the change cells: green for increase, red for decrease, neutral for flat.
                var chgColor = chg > 0 ? '#15803d' : chg < 0 ? '#b91c1c' : '#6b7280';
                var chgSign = chg > 0 ? '+' : chg < 0 ? '−' : '';
                var chgCell;
                var chgKind = contractChangeKind(fy24Known, fy24, fy25);
                if (chgKind === 'unknown') {
                    chgCell = '<span style="color:#6b7280;" title="' + (contractorPeriod ? 'No ' + contractorPeriod.previousYear : 'No FY24') + ' data available for this contractor.">—</span>';
                } else if (chgKind === 'dropped') {
                    chgCell = '<span style="color:#b91c1c; font-weight:500;" title="' + (contractorPeriod ? 'Contractor was in the ' + contractorPeriod.previousYear + ' list but not in the ' + contractorPeriod.currentYear + ' list for the same months.' : 'Contractor was in our FY24 top-2000 sample but had zero FY25 contracts.') + '">DROPPED</span>';
                } else {
                    chgCell = '<span style="color:' + chgColor + ';">' + chgSign + '$' + Math.abs(chg).toLocaleString(undefined, { maximumFractionDigits: 0 }) + '</span>';
                }
                var chgPctCell;
                if (chgPct == null) {
                    chgPctCell = '<span style="color:#9ca3af;">—</span>';
                } else {
                    var pctSign = chgPct > 0 ? '+' : chgPct < 0 ? '−' : '';
                    chgPctCell = '<span style="color:' + chgColor + ';">' + pctSign + Math.abs(chgPct).toFixed(1) + '%</span>';
                }

                tableHtml +=
                    '<td style="padding: 12px; text-align: right; color: #1f2937;">' + fy24Cell + '</td>' +
                    '<td style="padding: 12px; text-align: right; color: #1e3a5f; font-weight: 500;">' + fy25Cell + '</td>' +
                    '<td style="padding: 12px; text-align: right;">' + chgCell + '</td>' +
                    '<td style="padding: 12px; text-align: right;">' + chgPctCell + '</td>';
            } else {
                tableHtml +=
                    '<td style="padding: 12px; text-align: right; color: #1e3a5f; font-weight: 500;">$' + (contractor.amount || 0).toLocaleString() + '</td>';
            }
            tableHtml += '</tr>';
        });

        tableHtml += '</tbody></table></div>';

        // Combine all parts. The FY24-vs-FY25 scatter is NOT part of this
        // container: it renders into #fy-scatter-outer, which sits BELOW the
        // pagination controls and the source note (placement per PM
        // 2026-07-20; the first version landed mid-widget).
        container.innerHTML = headerHtml + filterHtml + paginationHtml + tableHtml +
            (paginationHtml ? '<div style="margin-top: 16px;">' + paginationHtml + '</div>' : '');

        wireUnlimitedFilterBar(agencyId, contractors.length);
        annotateUeiMode(container);

        // Sort handlers (CSP-safe: addEventListener, no inline onclick).
        var utable = document.getElementById('unlimited-table-' + agencyId);
        if (utable) {
            utable.querySelectorAll('th[data-usort]').forEach(function (th) {
                function doSort() { sortUnlimitedContractors(agencyId, th.getAttribute('data-usort')); }
                th.addEventListener('click', doSort);
                th.addEventListener('keydown', function (e) {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doSort(); }
                });
            });
        }

        // Activate provenance badges after table is rendered
        if (window.TSCProvenance && typeof window.TSCProvenance.addContractorProvenanceBadges === 'function') {
            setTimeout(() => {
                window.TSCProvenance.addContractorProvenanceBadges();
                console.log('Provenance badges added after contractor table render');
            }, 100);
        }
    }

    // Build pagination controls HTML
    function buildPaginationControls(agencyId, pagination) {
        var currentPage = pagination.page;
        var totalPages = Math.ceil(pagination.totalResults / pagination.limit);

        var html = '<div style="display: flex; align-items: center; justify-content: space-between; margin: 16px 0;">';

        // Page size selector (class not id — duplicated across top/bottom blocks)
        html += '<div style="display: flex; align-items: center; gap: 8px;">' +
            '<label style="font-size: 14px; color: #6b7280;">Show:</label>' +
            '<select class="contractor-limit-select" style="padding: 4px 8px; border: 1px solid #d1d5db; border-radius: 4px; font-size: 14px;">' +
            '<option value="20"' + (pagination.limit === 20 ? ' selected' : '') + '>20</option>' +
            '<option value="50"' + (pagination.limit === 50 ? ' selected' : '') + '>50</option>' +
            '<option value="100"' + (pagination.limit === 100 ? ' selected' : '') + '>100</option>' +
            '<option value="-1"' + (pagination.limit === -1 ? ' selected' : '') + '>All</option>' +
            '</select></div>';

        // Page navigation
        html += '<div style="display: flex; align-items: center; gap: 8px;">';

        // Previous button (use class, not id — pagination block is rendered
        // both above and below the table; ids would collide)
        var prevDisabled = currentPage <= 1;
        html += '<button class="contractor-prev-btn" data-agency="' + agencyId + '" data-page="' + (currentPage - 1) + '" ' +
            'style="padding: 6px 12px; border: 1px solid #d1d5db; border-radius: 4px; background: ' + (prevDisabled ? '#f9fafb' : 'white') + '; color: ' + (prevDisabled ? '#9ca3af' : '#374151') + '; cursor: ' + (prevDisabled ? 'default' : 'pointer') + ';" ' +
            (prevDisabled ? 'disabled' : '') + '>Previous</button>';

        // Page info
        html += '<span style="padding: 0 12px; font-size: 14px; color: #6b7280;">Page ' + currentPage + ' of ' + totalPages + '</span>';

        // Next button
        var nextDisabled = currentPage >= totalPages;
        html += '<button class="contractor-next-btn" data-agency="' + agencyId + '" data-page="' + (currentPage + 1) + '" ' +
            'style="padding: 6px 12px; border: 1px solid #d1d5db; border-radius: 4px; background: ' + (nextDisabled ? '#f9fafb' : 'white') + '; color: ' + (nextDisabled ? '#9ca3af' : '#374151') + '; cursor: ' + (nextDisabled ? 'default' : 'pointer') + ';" ' +
            (nextDisabled ? 'disabled' : '') + '>Next</button>';

        html += '</div></div>';

        // Add event listeners for pagination controls. The pagination block is
        // rendered twice (above + below the table); use querySelectorAll to
        // wire every instance.
        setTimeout(function() {
            var limitSelects = document.querySelectorAll('.contractor-limit-select');
            limitSelects.forEach(function (sel) {
                sel.addEventListener('change', function() {
                    handleUnlimitedLimitChange(agencyId, parseInt(this.value));
                });
            });

            document.querySelectorAll('.contractor-prev-btn').forEach(function (btn) {
                if (btn.disabled) return;
                btn.addEventListener('click', function() {
                    var agency = this.dataset.agency;
                    var page = parseInt(this.dataset.page);
                    handleUnlimitedPageChange(agency, page);
                });
            });

            document.querySelectorAll('.contractor-next-btn').forEach(function (btn) {
                if (btn.disabled) return;
                btn.addEventListener('click', function() {
                    var agency = this.dataset.agency;
                    var page = parseInt(this.dataset.page);
                    handleUnlimitedPageChange(agency, page);
                });
            });
        }, 0);

        return html;
    }

    // ============================================================================
    // UTILITIES
    // ============================================================================
    function escapeHtml(text) {
        var div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    // ========================================================================
    // SME.2 (shipped 2026-11-07): awarded vs outlaid. Bars (variant A) are the
    // default; ?outlays=table still shows the mockup table and ?outlays=off
    // hides the panel. Data semantics (see
    // [internal note, not in this copy]): both figures are to-date totals;
    // null outlays mean USASpending links none to the award, never zero.
    // Negative totals (76 awards, 13 in the shown top tens, 2026-11-07) are
    // net adjustments as USASpending reports them: no bar, labeled.
    var awardOutlaysData = null;
    var awardOutlaysLoading = null;

    function loadAwardOutlays() {
        if (awardOutlaysData) return Promise.resolve(awardOutlaysData);
        if (!awardOutlaysLoading) {
            awardOutlaysLoading = fetch('data/award_outlays_fy2025.json')
                .then(function (r) { return r.ok ? r.json() : null; })
                .then(function (d) { awardOutlaysData = d; return d; })
                .catch(function () { return null; });
        }
        return awardOutlaysLoading;
    }

    function outlaysVariant() {
        var m = /[?&]outlays=(bars|table|off)/.exec(window.location.search);
        if (!m) return 'bars';
        return m[1] === 'off' ? null : m[1];
    }

    function fmtMoney(v) {
        if (v == null) return '';
        if (v < 0) return '\u2212' + fmtMoney(-v);
        if (v >= 1e9) return '$' + (v / 1e9).toFixed(1) + 'B';
        if (v >= 1e6) return '$' + (v / 1e6).toFixed(0) + 'M';
        return '$' + Math.round(v / 1e3) + 'K';
    }

    function outlaysCaption() {
        return '<p style="font-size:11px; color:#6b7280; margin:6px 0 14px; line-height:1.5;">'
            + 'Award value (obligations to date) vs outlays (payments to date that agencies have linked '
            + 'to the award) for the largest contracts with FY2025 activity. Neither is a single-year amount. '
            + '\u201cNot reported\u201d means USASpending has no outlay figure for the award, never that '
            + 'nothing was paid. A negative outlay total is a net adjustment, not a payment, so it gets no bar. '
            + 'Source: USASpending.gov award records, fetched 2026-08-28.</p>';
    }

    function awardLabel(a) {
        var desc = (a.description || '').toLowerCase();
        desc = desc.length > 60 ? desc.slice(0, 57) + '\u2026' : desc;
        return '<a href="https://www.usaspending.gov/award/' + encodeURIComponent(a.usa_id || '')
            + '" target="_blank" rel="noopener noreferrer" style="color:#1a1a1a; text-decoration:none; font-weight:600;">'
            + escapeHtml(a.recipient || a.award_id) + '</a>'
            + (desc ? '<span style="color:#6b7280;"> \u2014 ' + escapeHtml(desc) + '</span>' : '');
    }

    function renderOutlaysBars(rows) {
        var maxAwarded = Math.max.apply(null, rows.map(function (a) { return a.awarded || 0; }));
        return rows.map(function (a) {
            var wAward = maxAwarded > 0 ? Math.max(2, 100 * (a.awarded || 0) / maxAwarded) : 0;
            var neg = a.outlaid != null && a.outlaid < 0;
            var has = a.outlaid != null && !neg;
            var pct = (has && a.awarded > 0) ? Math.round(100 * a.outlaid / a.awarded) : null;
            var wOut = pct != null ? Math.min(100, Math.max(1, pct)) : 0;
            var right = has
                ? fmtMoney(a.outlaid) + ' outlaid of ' + fmtMoney(a.awarded) + ' (' + pct + '%)'
                : fmtMoney(a.awarded) + ' awarded \u00b7 <span style="color:#9ca3af;">'
                    + (neg ? 'net outlay adjustment ' + fmtMoney(a.outlaid) : 'outlays not reported') + '</span>';
            return '<div style="margin-bottom:10px;">'
                + '<div style="font-size:12px; margin-bottom:3px; display:flex; justify-content:space-between; gap:12px;">'
                + '<span style="min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + awardLabel(a) + '</span>'
                + '<span style="flex:none; font-size:11px; color:#374151;">' + right + '</span></div>'
                + '<div style="position:relative; height:14px; background:#f3f4f6; border-radius:4px; overflow:hidden;">'
                + '<div style="position:absolute; inset:0 auto 0 0; width:' + wAward + '%; background:#bfdbfe; border-radius:4px;"></div>'
                + (has
                    ? '<div style="position:absolute; inset:0 auto 0 0; width:' + (wAward * wOut / 100) + '%; background:#1e40af; border-radius:4px 0 0 4px;"></div>'
                    : '<div style="position:absolute; inset:0 auto 0 0; width:' + wAward + '%; background:repeating-linear-gradient(45deg,#e5e7eb,#e5e7eb 4px,#f3f4f6 4px,#f3f4f6 8px); border-radius:4px;"></div>')
                + '</div></div>';
        }).join('')
        + '<div style="font-size:11px; color:#6b7280; margin-top:4px;">'
        + '<span style="display:inline-block; width:10px; height:10px; background:#bfdbfe; border-radius:2px; margin-right:4px;"></span>awarded'
        + '<span style="display:inline-block; width:10px; height:10px; background:#1e40af; border-radius:2px; margin:0 4px 0 14px;"></span>outlaid'
        + '<span style="display:inline-block; width:10px; height:10px; background:repeating-linear-gradient(45deg,#e5e7eb,#e5e7eb 3px,#f3f4f6 3px,#f3f4f6 6px); border-radius:2px; margin:0 4px 0 14px;"></span>outlays not reported</div>';
    }

    function renderOutlaysTable(rows) {
        var body = rows.map(function (a) {
            var neg = a.outlaid != null && a.outlaid < 0;
            var pct = (a.outlaid != null && !neg && a.awarded > 0) ? Math.round(100 * a.outlaid / a.awarded) : null;
            return '<tr style="border-bottom:1px solid #f3f4f6;">'
                + '<td style="padding:7px 10px; font-size:12px; max-width:420px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + awardLabel(a) + '</td>'
                + '<td style="padding:7px 10px; font-size:12px; text-align:right; white-space:nowrap;">' + fmtMoney(a.awarded) + '</td>'
                + '<td style="padding:7px 10px; font-size:12px; text-align:right; white-space:nowrap;">'
                + (a.outlaid == null ? '<span style="color:#9ca3af;">not reported</span>'
                    : neg ? '<span style="color:#9ca3af;">' + fmtMoney(a.outlaid) + ' (net adjustment)</span>'
                    : fmtMoney(a.outlaid)) + '</td>'
                + '<td style="padding:7px 10px; font-size:12px; text-align:right; white-space:nowrap;">'
                + (pct != null
                    ? '<span style="display:inline-block; min-width:60px; background:#f3f4f6; border-radius:3px; position:relative; height:12px; vertical-align:middle; margin-right:6px; width:60px;">'
                        + '<span style="position:absolute; inset:0 auto 0 0; width:' + Math.min(100, pct) + '%; background:#1e40af; border-radius:3px;"></span></span>'
                        + pct + '%'
                    : '<span style="color:#9ca3af;">\u2014</span>') + '</td></tr>';
        }).join('');
        return '<table style="width:100%; border-collapse:collapse;">'
            + '<thead><tr style="border-bottom:2px solid #e5e7eb;">'
            + '<th style="padding:7px 10px; font-size:11px; text-align:left; color:#6b7280;">CONTRACT</th>'
            + '<th style="padding:7px 10px; font-size:11px; text-align:right; color:#6b7280;">AWARDED TO DATE</th>'
            + '<th style="padding:7px 10px; font-size:11px; text-align:right; color:#6b7280;">OUTLAID TO DATE</th>'
            + '<th style="padding:7px 10px; font-size:11px; text-align:right; color:#6b7280;">% OUTLAID</th>'
            + '</tr></thead><tbody>' + body + '</tbody></table>';
    }

    function renderAwardOutlaysPanel(agencyId) {
        var variant = outlaysVariant();
        var host = document.getElementById('award-outlays-panel');
        if (!variant) { if (host) host.remove(); return; }
        var anchorEl = document.getElementById('top-contractors-container');
        if (!anchorEl) return;
        if (!host) {
            host = document.createElement('div');
            host.id = 'award-outlays-panel';
            host.style.cssText = 'margin-top:28px;';
            anchorEl.parentNode.appendChild(host);
        }
        loadAwardOutlays().then(function (data) {
            var rows = data && data.agencies && data.agencies[agencyId];
            if (!rows || !rows.length) { host.innerHTML = ''; return; }
            var top = rows.slice(0, 10);
            host.innerHTML = '<h4 style="font-size:14px; font-weight:600; color:#374151; margin-bottom:4px;">'
                + 'Largest Contracts: Awarded vs Outlaid</h4>'
                + outlaysCaption()
                + (variant === 'bars' ? renderOutlaysBars(top) : renderOutlaysTable(top));
        });
    }

    function boot() {
        setupCategoryDimToggle();
        init();
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
