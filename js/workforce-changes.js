/**
 * workforce-changes.js
 * Visualizes federal workforce changes. The Separation Rate + How Employees Left
 * charts and the agency table use the OPM Workforce Changes analytics export
 * (since 2025-01-20 through August 2026); the summary boxes use employment_baseline
 * and the headcount chart uses fedscope_changes.
 */

(function() {
    'use strict';

    const charts = {};
    let data = null;
    let sortCol = 'net_change';
    let sortAsc = true;

    // WALK.3: the department names link to [page not in this copy], which is a
    // Tier-3 page. This page (workforce-changes) is Tier 1 (Public). So a Public
    // viewer saw blue links that 403 ("This page is not available on your
    // account") when clicked, a forbidden dead end. Never show a link that
    // 403s for the current role (see the no-buttons-to-forbidden rule). Mirror
    // the server gate: canAccessTier() blocks Tier >= 2 only for role 'user'
    // (Public); every other role passes. Read the same user_role cookie and
    // ?as= preview that role-nav-hider.js uses so this matches exactly.
    function isPublicViewer() {
        var m = document.cookie.match(/(?:^|; )user_role=([^;]*)/);
        var cookieRole = m ? decodeURIComponent(m[1]) : '';
        var adminRoles = ['PM', 'dev'];
        var previewAllowed = ['user', 'viewer', 'tester'];
        var asParam = new URLSearchParams(window.location.search).get('as');
        var effective = (adminRoles.indexOf(cookieRole) !== -1 &&
                         previewAllowed.indexOf(asParam) !== -1) ? asParam : cookieRole;
        // Empty cookie (anonymous) is treated as Public: safest default, and it
        // matches how an unauthenticated request would be gated server-side.
        return effective === 'user' || effective === '';
    }

    function fmt(n) {
        if (n == null) return '--';
        return n.toLocaleString('en-US');
    }

    function fmtPct(n) {
        if (n == null) return '--';
        return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
    }

    function fmtShort(n) {
        const abs = Math.abs(n);
        if (abs >= 1e6) return (n / 1e6).toFixed(1) + 'M';
        if (abs >= 1e3) return (n / 1e3).toFixed(1) + 'K';
        return fmt(n);
    }

    // Bounds for two value axes so that zero falls at the same pixel on both.
    // Both axes take the smaller negative-side share, reached by stretching
    // the positive side of the other axis, so no axis runs past its own most
    // negative value (a percent axis never goes below its lowest bar). Nulls
    // are ignored. Returns {x: {min, max}, x2: {min, max}}.
    function alignZero(a, b) {
        function span(vals) {
            var v = vals.filter(function (n) { return n != null && isFinite(n); });
            return {
                neg: Math.max(0, -Math.min.apply(null, v.concat([0]))),
                pos: Math.max(0, Math.max.apply(null, v.concat([0])))
            };
        }
        var sa = span(a), sb = span(b);
        function share(s) { return s.neg + s.pos > 0 ? s.neg / (s.neg + s.pos) : 0; }
        var lo = Math.min(share(sa), share(sb)), hi = Math.max(share(sa), share(sb));
        // If one axis has no negatives, the other's negatives still need room.
        var f = lo > 0 ? lo : hi;
        function bounds(s) {
            var neg = s.neg, pos = s.pos;
            if (f > 0 && f < 1) {
                if (share(s) > f) pos = neg * (1 - f) / f;
                else if (share(s) < f) neg = f * pos / (1 - f);
            }
            return { min: -neg * 1.05, max: pos * 1.05 };
        }
        return { x: bounds(sa), x2: bounds(sb) };
    }

    // REL.6: the top summary boxes now show the governmentwide
    // Current-month OPM headcount level change (the same cut Federal Overview shows), NOT
    // the stale GAO Jan-Jun 2025 flow. Sourced from data/employment_baseline.json so
    // this page and Federal Overview report identical governmentwide totals. The GAO
    // flow (data.totals) still drives the labeled charts and table below.
    function renderStats() {
        fetch('/data/employment_baseline.json', { cache: 'no-cache' })
            .then(function(r) { return r.json(); })
            .then(function(b) {
                document.getElementById('stat-baseline').textContent = fmt(b.baseline.total);
                document.getElementById('stat-current').textContent = fmt(b.current.total);
                document.getElementById('stat-net').textContent = fmt(b.net_change);
                document.getElementById('stat-net-pct').textContent = fmtPct(b.pct_change) + ' of workforce';
            })
            .catch(function(e) { console.error('employment_baseline load failed', e); });
    }

    // (renderNetChangeChart removed 2026-07-23: REL.tgC.1 dropped the GAO Net
    // Staffing Change chart, deleting both its init() call and the
    // net-change-chart canvas. The function was left orphaned and would throw
    // on the missing canvas if ever re-wired. renderHeadcountChangeChart below
    // is the OPM headcount-delta chart that was kept.)

    // REL.6/REL.7 (2026-07-22): the current-month companion to the GAO net-change
    // chart. This is a HEADCOUNT DELTA (employment level Jan 2025 vs October 2026),
    // a different measure than GAO's six-month hires-minus-separations flow, so
    // it is drawn as its own chart with its own labels rather than replacing the
    // GAO one. Source: data/fedscope_changes.json (FORM-computed from OPM FedScope
    // record cubes), the 24 CFO Act agencies (batch B2b). No hires/separations breakdown exists
    // for this measure, so the tooltip shows the two levels, not a flow.
    function shortAgencyName(full) {
        if (!full) return '';
        return full
            .replace(/^Department of the /, '')
            .replace(/^Department of /, '')
            .replace(/^U\.S\. /, '')
            .replace(/ and /g, ' & ');
    }

    function renderHeadcountChangeChart() {
        var canvas = document.getElementById('headcount-change-chart');
        if (!canvas || typeof Chart === 'undefined') return;
        fetch('/data/fedscope_changes.json')
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                if (!d || !d.agencies) return;
                var rows = Object.keys(d.agencies).map(function (k) {
                    var a = d.agencies[k];
                    var base = a.baseline_total, cur = a.current_total, net = a.net_change;
                    var pct = (base ? (net / base) * 100 : null);
                    return { name: shortAgencyName(a.name), fullName: a.name, base: base, cur: cur, net: net, pct: pct, components: a.components || null };
                }).filter(function (a) { return a.net != null; });
                // TDY.65 (widget feedback 2026-08-13): one canonical order for every
                // per-agency chart on this page: January 2025 baseline headcount,
                // largest agency first. Stated in each caption. The ranking key is
                // the OPM Workforce Changes export's avg_workforce (data.agencies,
                // loaded before this renders; full names match exactly), NOT this
                // file's own baseline_total: when the two files came from different
                // sources (the old public cube counted 158,898 DoD civilians),
                // ranking each chart by its own file put DoD in two different
                // places. Since TDY.7 both hold the Jan 2025 count (DoD 774,572).
                // Fallback to the local baseline if a name ever misses.
                var rankByName = {};
                if (data && data.agencies) {
                    data.agencies.forEach(function (a) { rankByName[a.name] = a.avg_workforce || 0; });
                }
                rows.forEach(function (r) { r.rank = rankByName[r.fullName] || r.base; });
                rows.sort(function (a, b) { return b.rank - a.rank; });

                // The count axis (top) and percent axis (bottom) must put zero
                // at the same place, or the zero line drawn from the count axis
                // cuts through percent bars. Give both axes the same share of
                // width on the negative side, with 5% padding.
                var zeroBounds = alignZero(
                    rows.map(function (a) { return a.net; }),
                    rows.map(function (a) { return a.pct; })
                );

                charts.headcountChange = new Chart(canvas.getContext('2d'), {
                    type: 'bar',
                    data: {
                        labels: rows.map(function (a) { return a.name; }),
                        // WALK.1 (tech-lead walkthrough 2026-08-07): two value axes so
                        // both the absolute headcount change AND the percent change
                        // read at once. A big department can shed thousands of jobs
                        // that are a small share of its workforce, while a small one
                        // loses few in count but a large percentage; one bar per
                        // agency hid that. Two grouped bars per agency: net count on
                        // the top x-axis, percent on a bottom x-axis (x2).
                        // TDY.66 (widget feedback 2026-08-13): within each agency
                        // pair the count bar draws above the percent bar, so the
                        // axes mirror that: counts on top, percentages on bottom.
                        datasets: [
                            {
                                label: 'Headcount change (count)',
                                data: rows.map(function (a) { return a.net; }),
                                backgroundColor: rows.map(function (a) { return a.net >= 0 ? '#059669' : '#dc2626'; }),
                                borderRadius: 2,
                                xAxisID: 'x'
                            },
                            {
                                label: 'Headcount change (%)',
                                data: rows.map(function (a) { return a.pct; }),
                                // Lighter, hollow-ish tints so the percent bar reads
                                // as the secondary series against the solid count bar.
                                backgroundColor: rows.map(function (a) { return (a.pct != null && a.pct >= 0) ? '#6ee7b7' : '#fca5a5'; }),
                                borderRadius: 2,
                                xAxisID: 'x2'
                            }
                        ]
                    },
                    options: {
                        indexAxis: 'y',
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: {
                            // Legend on now: with two series a reader needs to know
                            // which bar is count and which is percent.
                            legend: { display: true, position: 'top', labels: { font: { size: 11 }, boxWidth: 12 } },
                            tooltip: {
                                callbacks: {
                                    label: function (ctx) {
                                        var a = rows[ctx.dataIndex];
                                        if (ctx.datasetIndex === 1) {
                                            return 'Percent change: ' + (a.pct != null ? fmtPct(a.pct) : 'n/a');
                                        }
                                        return 'Headcount change: ' + fmt(a.net) + (a.pct != null ? ' (' + fmtPct(a.pct) + ')' : '');
                                    },
                                    afterLabel: function (ctx) {
                                        if (ctx.datasetIndex !== 0) return undefined;
                                        var a = rows[ctx.dataIndex];
                                        var lines = ['Jan 2025: ' + fmt(a.base) + ' | October 2026: ' + fmt(a.cur)];
                                        // Defense is four FedScope agencies (DD, AR, NV, AF);
                                        // list them so the combined figure is inspectable.
                                        if (a.components) {
                                            a.components.forEach(function (c) {
                                                lines.push('  ' + c.name + ': ' + fmt(c.change) + ' (' + fmt(c.baseline) + ' to ' + fmt(c.current) + ')');
                                            });
                                        }
                                        return lines;
                                    }
                                }
                            }
                        },
                        scales: {
                            // Top axis: absolute count (TDY.66: matches the upper
                            // bar of each pair).
                            x: {
                                position: 'top',
                                min: zeroBounds.x.min,
                                max: zeroBounds.x.max,
                                grid: { color: '#f3f4f6' },
                                title: { display: true, text: 'Change in employees (count)', font: { size: 11 } },
                                ticks: { callback: function (v) { return fmtShort(v); } }
                            },
                            // Bottom axis: percent change (TDY.66: matches the lower
                            // bar of each pair). Its own grid off so the two grids do
                            // not overlap into visual noise.
                            x2: {
                                position: 'bottom',
                                min: zeroBounds.x2.min,
                                max: zeroBounds.x2.max,
                                grid: { drawOnChartArea: false },
                                title: { display: true, text: 'Change in employees (%)', font: { size: 11 } },
                                // min/max come from alignZero, so the end ticks are
                                // unrounded values; round every label for display.
                                ticks: {
                                    callback: function (v) {
                                        var r = Math.abs(v) >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
                                        return r + '%';
                                    }
                                }
                            },
                            y: { grid: { display: false }, ticks: { font: { size: 11 } } }
                        }
                    },
                    plugins: [{
                        id: 'zeroLineHc',
                        afterDraw: function (chart) {
                            var zeroX = chart.scales.x.getPixelForValue(0);
                            var c = chart.ctx;
                            c.save();
                            c.strokeStyle = '#374151';
                            c.lineWidth = 1;
                            c.beginPath();
                            c.moveTo(zeroX, chart.chartArea.top);
                            c.lineTo(zeroX, chart.chartArea.bottom);
                            c.stroke();
                            c.restore();
                        }
                    }]
                });
            })
            .catch(function () { /* honest no-op: chart just does not draw if data missing */ });
    }

    // REL.tgC.2 (2026-07-23): "Separations by Agency" with a Counts / Rate% toggle.
    // Counts (default) come straight from the OPM export. Rate% divides by the
    // FedScope Sep-2024 per-agency headcount (a snapshot denominator, so it is
    // snapshot-normalized, not a period average) and only shows agencies that have
    // one -- separation_pct is null for the Non-CFO aggregate, which is dropped
    // from the rate view rather than given a fabricated denominator.
    var sepRateView = 'counts';  // 'counts' | 'rate'

    function renderSeparationRateChart() {
        var isRate = sepRateView === 'rate';
        var rows = data.agencies.slice();
        if (isRate) {
            rows = rows.filter(function(a) { return a.separation_pct != null; });
        }
        // TDY.65: canonical order (Jan 2025 headcount, largest first) in both
        // views, matching the headcount chart above and the agency detail list
        // below. Rows without a baseline (the Non-CFO aggregate) sink to the end.
        rows.sort(function(a, b) { return (b.avg_workforce || 0) - (a.avg_workforce || 0); });

        var canvas = document.getElementById('separation-rate-chart');
        if (charts.sepRate) { charts.sepRate.destroy(); }
        var ctx = canvas.getContext('2d');

        charts.sepRate = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: rows.map(function(a) { return a.short_name; }),
                datasets: [{
                    label: isRate ? 'Separation Rate' : 'Separations',
                    data: rows.map(function(a) { return isRate ? a.separation_pct : a.separations; }),
                    backgroundColor: rows.map(function(a) {
                        if (isRate) {
                            if (a.separation_pct >= 20) return '#dc2626';
                            if (a.separation_pct >= 12) return '#f59e0b';
                            if (a.separation_pct >= 8) return '#3b82f6';
                            return '#6b7280';
                        }
                        return '#2e5a87';
                    }),
                    borderRadius: 2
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
                            label: function(ctx) {
                                var a = rows[ctx.dataIndex];
                                if (isRate) {
                                    return a.separation_pct + '% (' + fmt(a.separations) + ' of ' + fmt(a.avg_workforce) + ' Jan 2025)';
                                }
                                return fmt(a.separations) + ' separations';
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        beginAtZero: true,
                        grid: { color: '#f3f4f6' },
                        ticks: {
                            callback: function(v) { return isRate ? (v + '%') : fmtShort(v); }
                        }
                    },
                    y: {
                        grid: { display: false },
                        ticks: { font: { size: 11 } }
                    }
                }
            }
        });
    }

    function setupSepRateToggle() {
        var toggle = document.getElementById('sep-rate-toggle');
        if (!toggle) return;
        var buttons = toggle.querySelectorAll('button[data-sep-view]');
        var heading = document.getElementById('sep-rate-heading');
        var caption = document.getElementById('sep-rate-caption');
        buttons.forEach(function(btn) {
            btn.addEventListener('click', function() {
                var view = btn.getAttribute('data-sep-view');
                if (view === sepRateView) return;
                sepRateView = view;
                buttons.forEach(function(b) {
                    var active = b === btn;
                    b.setAttribute('aria-selected', active ? 'true' : 'false');
                    b.style.background = active ? '#2e5a87' : '#fff';
                    b.style.color = active ? '#fff' : '#1a1a1a';
                });
                if (view === 'rate') {
                    if (heading) heading.textContent = 'Separation Rate by Agency';
                    if (caption) caption.textContent = 'Separations as a share of each agency’s January 2025 workforce (snapshot-normalized), since January 20, 2025, through August 2026 (OPM Workforce Changes). Agencies without a matched baseline are omitted. Agencies ordered by January 2025 headcount, largest first, the same order as every agency chart on this page.';
                } else {
                    if (heading) heading.textContent = 'Separations by Agency';
                    if (caption) caption.textContent = 'Total separations by agency since January 20, 2025, through August 2026 (OPM Workforce Changes). Agencies ordered by January 2025 headcount, largest first, the same order as every agency chart on this page.';
                }
                renderSeparationRateChart();
            });
        });
    }

    function renderSeparationTypesChart() {
        // REL.9 (2026-07-22): show only mutually-exclusive, plottable categories.
        // The source array keeps every GAO row for provenance, but three are not
        // valid doughnut slices and are flagged pie_slice=false in the data:
        //   - Voluntary carried count:null (GAO gave 77%, not a count) so it drew
        //     as zero and terminations wrongly dominated; it now has a derived
        //     count and pie_slice=true.
        //   - RIF and Deaths have no GAO count (null) -> not plottable.
        //   - Probationary is a subset of Terminated -> excluded to avoid double
        //     counting. Fall back to "has a count" if the flag is absent (old data).
        var types = data.separation_types.filter(function (t) {
            return t.pie_slice !== undefined ? t.pie_slice : (t.count != null);
        });
        // REL.tgC.2 (2026-07-23): OPM native split is DRP vs Other separations.
        // DRP (the policy-driven wave) gets the data-blue accent; Other stays a
        // neutral gray. Colors keyed to type, not order. Legacy GAO type names are
        // kept below so the function still works if fed the old data shape.
        var colorFor = function (t) {
            var s = t.type || '';
            if (s.indexOf('Deferred Resignation') === 0 || s.indexOf('DRP') === 0) return '#2e5a87';
            if (s.indexOf('Other separations') === 0) return '#9ca3af';
            if (s.indexOf('Voluntary') === 0) return '#3b82f6';
            if (s.indexOf('Terminated') === 0) return '#dc2626';
            if (s.indexOf('Early retirement') === 0) return '#f59e0b';
            if (s.indexOf('Resigned') === 0) return '#8b5cf6';
            return '#6b7280';
        };
        var colors = types.map(colorFor);
        var ctx = document.getElementById('separation-types-chart').getContext('2d');

        charts.sepTypes = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: types.map(function(t) { return t.type; }),
                datasets: [{
                    data: types.map(function(t) { return t.count; }),
                    backgroundColor: colors,
                    borderWidth: 1,
                    borderColor: '#fff'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function(ctx) {
                                return fmt(ctx.raw) + ' (' + types[ctx.dataIndex].pct + ')';
                            }
                        }
                    }
                }
            }
        });

        // Build custom legend
        var legendEl = document.getElementById('separation-types-legend');
        var html = '';
        types.forEach(function(t, i) {
            html += '<div style="display: flex; align-items: center; gap: 8px;">';
            html += '<span style="display: inline-block; width: 12px; height: 12px; border-radius: 2px; background: ' + colors[i] + ';"></span>';
            html += '<span>' + t.type + ': <strong>' + fmt(t.count) + '</strong> (' + t.pct + ')</span>';
            html += '</div>';
        });
        legendEl.innerHTML = html;
    }

    function renderTable() {
        var agencies = data.agencies.slice().sort(function(a, b) {
            var va = a[sortCol], vb = b[sortCol];
            if (typeof va === 'string') {
                return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
            }
            // Null-safe numeric sort: nulls (e.g. Non-CFO separation_pct) sink.
            if (va == null && vb == null) return 0;
            if (va == null) return 1;
            if (vb == null) return -1;
            return sortAsc ? va - vb : vb - va;
        });

        var tbody = document.getElementById('agency-tbody');
        var html = '';
        // WALK.3: only link to the Tier-3 org chart for viewers who can actually
        // reach it. For Public viewers (and anonymous), render every department
        // as plain text so nobody clicks into a 403. This also removes the
        // "some clickable, some not" inconsistency: for a Public viewer all rows
        // are plain; for an elevated viewer the 15 CFO-Act departments (the ones
        // with an org_hierarchy dataset) link and the other 10 stay plain
        // because there is no org chart to link them to.
        var canLinkOrgChart = !isPublicViewer();
        agencies.forEach(function(a) {
            var isInFact = a.fact_key != null;
            var nameHtml = a.name;
            var netColor = a.net_change >= 0 ? '#059669' : '#dc2626';
            html += '<tr style="border-bottom: 1px solid #e5e7eb;">';
            html += '<td style="padding: 8px 12px; font-weight: 500;">' + nameHtml + ' <span style="color: #9ca3af; font-weight: 400;">(' + a.short_name + ')</span></td>';
            html += '<td style="text-align: right; padding: 8px 12px;">' + fmt(a.avg_workforce) + '</td>';
            html += '<td style="text-align: right; padding: 8px 12px;">' + fmt(a.separations) + '</td>';
            html += '<td style="text-align: right; padding: 8px 12px;">' + (a.separation_pct == null ? 'n/a' : a.separation_pct + '%') + '</td>';
            html += '<td style="text-align: right; padding: 8px 12px;">' + fmt(a.hires) + '</td>';
            html += '<td style="text-align: right; padding: 8px 12px; color: ' + netColor + '; font-weight: 600;">' + fmt(a.net_change) + '</td>';
            html += '<td style="text-align: right; padding: 8px 12px; color: ' + netColor + ';">' + fmtPct(a.net_change_pct) + '</td>';
            html += '</tr>';
        });
        tbody.innerHTML = html;
    }

    function setupTableSort() {
        var headers = document.querySelectorAll('#agency-table th[data-sort]');
        headers.forEach(function(th) {
            th.addEventListener('click', function() {
                var col = th.getAttribute('data-sort');
                if (sortCol === col) {
                    sortAsc = !sortAsc;
                } else {
                    sortCol = col;
                    sortAsc = col === 'name';
                }
                // Update header indicators
                headers.forEach(function(h) { h.style.color = '#374151'; });
                th.style.color = '#2563eb';
                renderTable();
            });
        });
    }

    function setupTabSwitching() {
        var tabs = document.querySelectorAll('.agency-view-tab');
        tabs.forEach(function(tab) {
            tab.addEventListener('click', function() {
                var targetView = tab.dataset.view;

                // Update tab states
                tabs.forEach(function(t) {
                    t.classList.remove('active');
                    t.setAttribute('aria-selected', 'false');
                });
                tab.classList.add('active');
                tab.setAttribute('aria-selected', 'true');

                // Show/hide content
                document.querySelectorAll('.agency-tab-content').forEach(function(content) {
                    content.style.display = 'none';
                });

                if (targetView === 'summary') {
                    document.getElementById('agency-summary-view').style.display = 'block';
                } else if (targetView === 'details') {
                    document.getElementById('agency-details-view').style.display = 'block';
                    renderAgencyDetails();
                }
            });
        });
    }

    function renderAgencyDetails() {
        var container = document.getElementById('agency-details-container');
        if (!container || !data) return;

        // TDY.65: same canonical order as the charts (Jan 2025 headcount, largest first).
        var agencies = data.agencies.slice().sort(function(a, b) { return (b.avg_workforce || 0) - (a.avg_workforce || 0); });

        var html = agencies.map(function(agency) {
            var separationRate = agency.separation_pct;
            // hire_pct is not in the data file; derive it from the same Jan 2025 denominator.
            var hireRate = agency.avg_workforce ? Math.round(agency.hires / agency.avg_workforce * 1000) / 10 : null;
            var netChangeClass = agency.net_change >= 0 ? 'positive' : 'negative';

            return `
                <div style="background: white; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; margin-bottom: 12px;">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px;">
                        <div>
                            <h3 style="font-size: 16px; font-weight: 600; color: #111827; margin: 0;">${agency.name}</h3>
                            <p style="font-size: 13px; color: #6b7280; margin: 4px 0 0 0;">Average workforce: ${fmt(agency.avg_workforce)}</p>
                        </div>
                        <div class="stat-value ${netChangeClass}" style="font-size: 18px; font-weight: 700;">
                            ${fmt(agency.net_change)}
                        </div>
                    </div>

                    <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 16px; font-size: 13px;">
                        <div>
                            <div style="color: #6b7280; margin-bottom: 2px;">Separations</div>
                            <div style="font-weight: 600;">${fmt(agency.separations)} (${separationRate}%)</div>
                        </div>
                        <div>
                            <div style="color: #6b7280; margin-bottom: 2px;">Hires and Transfers In</div>
                            <div style="font-weight: 600;">${fmt(agency.hires)} ${hireRate == null ? '' : '(' + hireRate + '%)'}</div>
                        </div>
                        <div>
                            <div style="color: #6b7280; margin-bottom: 2px;">Net Change</div>
                            <div style="font-weight: 600;" class="${netChangeClass}">${fmtPct(agency.net_change_pct)}</div>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        container.innerHTML = html;
    }

    function init() {
        // REL.tgC.2 (2026-07-23): the Separation Rate + How Employees Left charts
        // and the agency table now read the OPM Workforce Changes analytics export
        // (since 2025-01-20 through August 2026), NOT the stale GAO Jan-Jun 2025 data.
        // Built by scripts/build_opm_separations_display.py. renderStats and
        // renderHeadcountChangeChart fetch their own files and are unaffected.
        fetch('/data/separations_opm_by_agency.json')
            .then(function(r) { return r.json(); })
            .then(function(d) {
                data = d;
                renderStats();
                // REL.tgC.1 (2026-07-23): the GAO net-change chart is dropped; only
                // the OPM headcount change chart remains (now full-width).
                renderHeadcountChangeChart();
                renderSeparationRateChart();
                setupSepRateToggle();
                // WALK.2: renderSeparationTypesChart() removed (donut killed).
                renderTable();
                setupTableSort();
                setupTabSwitching();

                // Add provenance badges (OPM Workforce Changes, replacing GAO)
                setTimeout(function() {
                    if (typeof ProvenanceBadge !== 'undefined') {
                        const chartConfigs = [
                            { canvasId: 'separation-rate-chart', description: 'Separations by agency, OPM Workforce Changes (since Jan 20, 2025 through August 2026)' },
                            { canvasId: 'separation-types-chart', description: 'DRP vs other separations, OPM Workforce Changes (since Jan 20, 2025 through August 2026)' }
                        ];

                        chartConfigs.forEach(function(config) {
                            const canvas = document.getElementById(config.canvasId);
                            if (canvas && canvas.parentElement) {
                                const container = document.createElement('div');
                                container.className = 'chart-provenance-container';
                                container.style.cssText = 'position: absolute; top: 8px; right: 8px; z-index: 10;';
                                canvas.parentElement.style.position = 'relative';
                                canvas.parentElement.appendChild(container);

                                new ProvenanceBadge(container, {
                                    source: 'OPM Workforce Changes',
                                    sourceUrl: 'https://data.opm.gov/explore-data/analytics/workforce-changes',
                                    sourceTier: 'A',
                                    confidence: 'high',
                                    lastUpdated: '2026-07-15',
                                    notes: config.description,
                                    collectedAt: '2026-07-22T00:00:00Z',
                                    temporalHealth: 'high'
                                });
                            }
                        });
                    }
                }, 800);
            })
            .catch(function(err) {
                console.error('Failed to load OPM separations data (separations_opm_by_agency.json):', err);
            });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

// Rebuilt 2026-10-04 to give this file a new cache key after a stale edge copy.
