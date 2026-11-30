/**
 * Plum Book Charts - Political appointment analysis for Federal Overview page.
 * Uses Chart.js (loaded by federal-analysis.html).
 *
 * Data sources:
 *   data/plum_book_current.json     (OPM PLUM Data via ESCS API, as_of set by the data (currently 2026-07-18))
 *   data/plum_book_comparison.json  (Biden archive vs current snapshot)
 *
 * Note: "Plum Book" in this file's name refers historically to the print
 * Plum Book, but our data comes from the OPM PLUM digital directory
 * (per the PLUM Act of 2022), not the quadrennial print volume.
 * See [internal note, not in this copy].
 *
 * Agency set: the 24 CFO Act agencies from js/shared/cfo-act.js (generated from
 * data/cfo_act_agencies.json), which must load first. Labels are the canonical
 * short names; agencies outside the 24 are never charted, and any of the 24
 * missing from the data is named in #plum-coverage-note (plan
 * [internal note, not in this copy], batch B3, 2026-10-04).
 */

(function () {
    'use strict';

    var CFO_ACT = window.CFO_ACT;

    function agencyLabel(k) {
        return (CFO_ACT && CFO_ACT.byKey[k] && CFO_ACT.byKey[k].short) || k.toUpperCase();
    }

    // The keys to chart: the 24 in statutory order, those present in both files.
    var chartKeys = [];

    // Horizontal bar charts grow with the agency count so 24 bars stay legible
    // (the page's 400px boxes were sized for 15).
    function fitHeight(canvas, rows, perRow) {
        var box = canvas && canvas.parentElement;
        if (!box) return;
        var want = Math.max(400, rows * perRow + 80);
        box.style.height = want + 'px';
    }

    var currentData = null;
    var comparisonData = null;
    var vacancyChart = null;
    var changesChart = null;
    var typesChart = null;
    var scatterChart = null;

    async function init() {
        try {
            var results = await Promise.all([
                fetch('data/plum_book_current.json'),
                fetch('data/plum_book_comparison.json'),
            ]);
            if (results[0].ok) currentData = await results[0].json();
            if (results[1].ok) comparisonData = await results[1].json();
        } catch (e) {
            console.warn('Plum Book charts: could not load data', e);
            return;
        }

        if (!currentData || !comparisonData) return;

        chartKeys = (CFO_ACT ? CFO_ACT.order : Object.keys(currentData.agencies)).filter(function (k) {
            return currentData.agencies[k] && comparisonData.agencies[k];
        });
        var countEl = document.getElementById('plum-agency-count');
        if (countEl) countEl.textContent = String(chartKeys.length);
        if (CFO_ACT && CFO_ACT.coverageNote) {
            CFO_ACT.coverageNote(document.getElementById('plum-coverage-note'), chartKeys,
                { source: 'the OPM Plum Book export' });
        }

        renderVacancyChart();
        renderChangesChart();
        renderTypesChart();
        renderScatterChart();
    }

    function getAgenciesSorted(sortFn) {
        var keys = chartKeys.slice();
        keys.sort(sortFn);
        return keys;
    }

    // Chart A: Vacancy Rate by Agency (horizontal bar)
    function renderVacancyChart() {
        var canvas = document.getElementById('plum-vacancy-chart');
        if (!canvas) return;

        var agencies = getAgenciesSorted(function (a, b) {
            var aData = currentData.agencies[a];
            var bData = currentData.agencies[b];
            var aPct = aData.total_positions > 0 ? aData.vacant / aData.total_positions : 0;
            var bPct = bData.total_positions > 0 ? bData.vacant / bData.total_positions : 0;
            return bPct - aPct;
        });

        var labels = agencies.map(function (k) { return agencyLabel(k); });
        var vacPcts = agencies.map(function (k) {
            var d = currentData.agencies[k];
            return d.total_positions > 0 ? Math.round(1000 * d.vacant / d.total_positions) / 10 : 0;
        });
        var colors = vacPcts.map(function (p) {
            return p > 30 ? '#dc2626' : p > 20 ? '#d97706' : '#0d9488';
        });

        fitHeight(canvas, agencies.length, 18);
        vacancyChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Vacancy Rate (%)',
                    data: vacPcts,
                    backgroundColor: colors,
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
                                var key = agencies[ctx.dataIndex];
                                var d = currentData.agencies[key];
                                var lines = [d.vacant + ' of ' + d.total_positions + ' vacant (' + ctx.raw + '%)'];
                                // Split career appointments (CA) from every other type.
                                if (d.vacant_by_type && d.by_type) {
                                    var caTot = d.by_type.CA || 0;
                                    var caVac = d.vacant_by_type.CA || 0;
                                    lines.push('Career (CA): ' + caVac + ' of ' + caTot + ' vacant');
                                    lines.push('All other types: ' + (d.vacant - caVac) + ' of ' + (d.total_positions - caTot) + ' vacant');
                                }
                                return lines;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        beginAtZero: true,
                        // Was 70, which clipped USAID's 97% bar; rates run 0-100.
                        max: 100,
                        title: { display: true, text: 'Vacancy Rate (%)' },
                        ticks: { callback: function (v) { return v + '%'; } }
                    }
                }
            }
        });
    }

    // Chart B: Position Changes, Biden vs Current (grouped bar)
    function renderChangesChart() {
        var canvas = document.getElementById('plum-changes-chart');
        if (!canvas) return;

        var agencies = getAgenciesSorted(function (a, b) {
            var aNet = comparisonData.agencies[a]?.net_change || 0;
            var bNet = comparisonData.agencies[b]?.net_change || 0;
            return aNet - bNet;
        });

        var labels = agencies.map(function (k) { return agencyLabel(k); });
        var bidenCounts = agencies.map(function (k) {
            return comparisonData.agencies[k]?.biden_positions || 0;
        });
        var currentCounts = agencies.map(function (k) {
            return comparisonData.agencies[k]?.current_positions || 0;
        });

        fitHeight(canvas, agencies.length, 24);
        changesChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [
                    {
                        label: 'Jan 2025 (end of prior term)',
                        data: bidenCounts,
                        backgroundColor: '#93c5fd',
                        borderRadius: 3
                    },
                    {
                        label: 'Current (Jul 2026)',
                        data: currentCounts,
                        backgroundColor: '#1e40af',
                        borderRadius: 3
                    }
                ]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    tooltip: {
                        callbacks: {
                            afterBody: function (ctx) {
                                var key = agencies[ctx[0].dataIndex];
                                var d = comparisonData.agencies[key];
                                var sign = d.net_change >= 0 ? '+' : '';
                                return 'Net change: ' + sign + d.net_change;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        beginAtZero: true,
                        title: { display: true, text: 'Total Positions' }
                    }
                }
            }
        });
    }

    // Chart C: Appointment Type Shifts (stacked bar showing political vs career)
    function renderTypesChart() {
        var canvas = document.getElementById('plum-types-chart');
        if (!canvas) return;

        // Sort by political share change
        var agencies = getAgenciesSorted(function (a, b) {
            var aComp = comparisonData.agencies[a] || {};
            var bComp = comparisonData.agencies[b] || {};
            var aShift = (aComp.political_current || 0) - (aComp.political_biden || 0);
            var bShift = (bComp.political_current || 0) - (bComp.political_biden || 0);
            return aShift - bShift;
        });

        var labels = agencies.map(function (k) { return agencyLabel(k); });
        var polBiden = agencies.map(function (k) { return comparisonData.agencies[k]?.political_biden || 0; });
        var polCurrent = agencies.map(function (k) { return comparisonData.agencies[k]?.political_current || 0; });
        var carBiden = agencies.map(function (k) { return comparisonData.agencies[k]?.career_biden || 0; });
        var carCurrent = agencies.map(function (k) { return comparisonData.agencies[k]?.career_current || 0; });

        fitHeight(canvas, agencies.length, 32);
        typesChart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [
                    { label: 'Political (Jan 2025)', data: polBiden, backgroundColor: '#fca5a5', borderRadius: 2 },
                    { label: 'Political (Current)', data: polCurrent, backgroundColor: '#dc2626', borderRadius: 2 },
                    { label: 'Career (Jan 2025)', data: carBiden, backgroundColor: '#93c5fd', borderRadius: 2 },
                    { label: 'Career (Current)', data: carCurrent, backgroundColor: '#1e40af', borderRadius: 2 }
                ]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'top', labels: { boxWidth: 12, font: { size: 11 } } }
                },
                scales: {
                    x: {
                        beginAtZero: true,
                        title: { display: true, text: 'Positions by Type' }
                    }
                }
            }
        });
    }

    // Chart D: Vacancy Rate vs Headcount Change (scatter)
    function renderScatterChart() {
        var canvas = document.getElementById('plum-scatter-chart');
        if (!canvas) return;

        // Build scatter data: x = vacancy rate, y = net position change %
        var points = [];
        var pointLabels = [];

        chartKeys.forEach(function (key) {
            var cur = currentData.agencies[key];
            var comp = comparisonData.agencies[key];
            if (!comp) return;

            var vacPct = cur.total_positions > 0 ? Math.round(1000 * cur.vacant / cur.total_positions) / 10 : 0;
            var changePct = comp.biden_positions > 0
                ? Math.round(1000 * comp.net_change / comp.biden_positions) / 10
                : 0;

            points.push({ x: vacPct, y: changePct });
            pointLabels.push(agencyLabel(key));
        });

        // NEXT 99: on a phone-width box the 24 labels need more room than
        // 400px gives the middle cluster, so the box grows and markers shrink.
        var narrow = canvas.parentElement && canvas.parentElement.clientWidth < 480;
        if (narrow) canvas.parentElement.style.height = '560px';

        scatterChart = new Chart(canvas, {
            type: 'scatter',
            data: {
                datasets: [{
                    label: 'Agencies',
                    data: points,
                    backgroundColor: '#1e40af',
                    pointRadius: narrow ? 4 : 6,
                    pointHoverRadius: narrow ? 6 : 8
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                // TDY.78: hovering anywhere selects the nearest point, so the
                // plot has no dead zones between markers.
                interaction: { mode: 'nearest', intersect: false, axis: 'xy' },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                return pointLabels[ctx.dataIndex] +
                                    ': ' + ctx.raw.x + '% vacant, ' +
                                    (ctx.raw.y >= 0 ? '+' : '') + ctx.raw.y + '% positions';
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Current Vacancy Rate (%)' },
                        // TDY.74 item 2: room for the right-most point's label.
                        grace: '10%',
                        ticks: { callback: function (v) { return v + '%'; } }
                    },
                    y: {
                        title: { display: true, text: 'Net Position Change vs Jan 2025 (%)' },
                        ticks: { callback: function (v) { return (v >= 0 ? '+' : '') + v + '%'; } }
                    }
                }
            },
            plugins: [{
                // Label each point with its agency name (NEXT 99, 2026-10-04).
                // With 24 agencies the middle of the plot is a tight cluster, so
                // labels are placed by placeScatterLabels: each label takes the
                // nearest free slot around its point that overlaps no other
                // label and no marker; a label pushed away from its point gets
                // a thin leader line back to it.
                afterDraw: function (chart) {
                    var ctx = chart.ctx;
                    var meta = chart.getDatasetMeta(0).data;
                    ctx.save();
                    ctx.font = LABEL_FONT;
                    var items = [];
                    meta.forEach(function (el, i) {
                        if (!el) return;
                        items.push({ x: el.x, y: el.y, w: Math.ceil(ctx.measureText(pointLabels[i]).width), h: LABEL_H });
                    });
                    var boxes = placeScatterLabels(items, {
                        area: chart.chartArea,
                        radius: chart.data.datasets[0].pointRadius
                    });
                    chart.$plumLabelBoxes = boxes;

                    ctx.strokeStyle = '#9ca3af';
                    ctx.lineWidth = 1;
                    boxes.forEach(function (b) {
                        if (!b.leader) return;
                        ctx.beginPath();
                        ctx.moveTo(b.leader.x1, b.leader.y1);
                        ctx.lineTo(b.leader.x2, b.leader.y2);
                        ctx.stroke();
                    });
                    ctx.fillStyle = '#374151';
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'middle';
                    boxes.forEach(function (b, i) {
                        ctx.fillText(pointLabels[i], b.left, b.top + b.h / 2);
                    });
                    ctx.restore();
                }
            }]
        });
    }

    var LABEL_FONT = '10px sans-serif';
    var LABEL_H = 12;

    // Place one text box per point so that no two boxes intersect, no box
    // covers any marker, and every box stays inside the plot area. Greedy:
    // the most crowded points choose first; each takes the closest free slot
    // on rings of growing distance around its point (16 directions per ring),
    // preferring right, then above. A box farther than LEADER_GAP from its
    // marker gets a leader segment from the marker's edge to the box, and
    // later boxes and leaders avoid crossing earlier ones.
    //
    // items: [{x, y, w, h}] point centre in canvas px and label size.
    // opts:  {area: {left, right, top, bottom}, radius: marker radius}.
    // Returns, in input order: [{left, top, w, h, leader: null | {x1,y1,x2,y2}}].
    var LEADER_GAP = 6;
    var AMBIG = 6;   // px a leaderless label must be nearer its own marker than any other
    function placeScatterLabels(items, opts) {
        var area = opts.area;
        var r = (opts.radius || 3) + 1;
        var PAD = 2;
        var RINGS = [0, 4, 9, 15, 22, 30, 40, 52, 66, 82, 100, 120, 145, 175, 210];
        var DIRS = [];
        for (var a = 0; a < 16; a++) {
            var ang = a * Math.PI / 8;
            DIRS.push({ ux: Math.cos(ang), uy: -Math.sin(ang), pref: a === 0 ? 0 : Math.min(a, 16 - a) * 0.4 + (Math.sin(ang) < 0 ? 0.3 : 0) });
        }

        function boxHitsBox(b, c) {
            return b.left < c.left + c.w + PAD && c.left < b.left + b.w + PAD &&
                   b.top < c.top + c.h + PAD && c.top < b.top + b.h + PAD;
        }
        function boxHitsCircle(b, cx, cy, rad) {
            var nx = Math.max(b.left, Math.min(cx, b.left + b.w));
            var ny = Math.max(b.top, Math.min(cy, b.top + b.h));
            return (nx - cx) * (nx - cx) + (ny - cy) * (ny - cy) < rad * rad;
        }
        function segHitsBox(s, b) {
            // Liang-Barsky clip of segment s against box b (shrunk by 0.5px so
            // a leader that just touches its own box's corner is not a hit).
            var x0 = b.left + 0.5, x1 = b.left + b.w - 0.5, y0 = b.top + 0.5, y1 = b.top + b.h - 0.5;
            var dx = s.x2 - s.x1, dy = s.y2 - s.y1, t0 = 0, t1 = 1;
            var p = [-dx, dx, -dy, dy], q = [s.x1 - x0, x1 - s.x1, s.y1 - y0, y1 - s.y1];
            for (var k = 0; k < 4; k++) {
                if (p[k] === 0) { if (q[k] < 0) return false; continue; }
                var t = q[k] / p[k];
                if (p[k] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
                else { if (t < t0) return false; if (t < t1) t1 = t; }
            }
            return true;
        }
        function segHitsCircle(s, cx, cy, rad) {
            var dx = s.x2 - s.x1, dy = s.y2 - s.y1, len2 = dx * dx + dy * dy;
            var t = len2 ? Math.max(0, Math.min(1, ((cx - s.x1) * dx + (cy - s.y1) * dy) / len2)) : 0;
            var px = s.x1 + t * dx - cx, py = s.y1 + t * dy - cy;
            return px * px + py * py < rad * rad;
        }
        function segsCross(s, u) {
            function orient(ax, ay, bx, by, cx, cy) { return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); }
            var d1 = orient(u.x1, u.y1, u.x2, u.y2, s.x1, s.y1), d2 = orient(u.x1, u.y1, u.x2, u.y2, s.x2, s.y2);
            var d3 = orient(s.x1, s.y1, s.x2, s.y2, u.x1, u.y1), d4 = orient(s.x1, s.y1, s.x2, s.y2, u.x2, u.y2);
            return d1 * d2 < 0 && d3 * d4 < 0;
        }
        function boxDist(b, px, py) {
            var dx = Math.max(b.left - px, 0, px - (b.left + b.w));
            var dy = Math.max(b.top - py, 0, py - (b.top + b.h));
            return Math.sqrt(dx * dx + dy * dy);
        }
        function leaderFor(it, b) {
            // From the marker's edge to the nearest point of the box.
            var nx = Math.max(b.left, Math.min(it.x, b.left + b.w));
            var ny = Math.max(b.top, Math.min(it.y, b.top + b.h));
            var dx = nx - it.x, dy = ny - it.y, d = Math.sqrt(dx * dx + dy * dy);
            if (d - r <= LEADER_GAP) return null;
            return { x1: it.x + dx / d * r, y1: it.y + dy / d * r, x2: nx, y2: ny };
        }

        // Crowded points first: count neighbours within 60px.
        var order = items.map(function (it, i) {
            var n = 0;
            items.forEach(function (o) { var dx = o.x - it.x, dy = o.y - it.y; if (dx * dx + dy * dy < 3600) n++; });
            return { i: i, n: n };
        }).sort(function (p, q) { return q.n - p.n || p.i - q.i; });

        var placed = [];   // {box, leader}
        var out = new Array(items.length);
        order.forEach(function (o) {
            var it = items[o.i];
            var best = null, bestCost = Infinity, fallback = null, fallbackCost = Infinity;
            for (var ri = 0; ri < RINGS.length && !best; ri++) {
                var dist = r + 2 + RINGS[ri];
                DIRS.forEach(function (dir) {
                    // Box centre sits so that the box's near side is `dist` from the point.
                    var cx = it.x + dir.ux * (dist + it.w / 2 * Math.abs(dir.ux));
                    var cy = it.y + dir.uy * (dist + it.h / 2 * Math.abs(dir.uy));
                    var b = { left: Math.round(cx - it.w / 2), top: Math.round(cy - it.h / 2), w: it.w, h: it.h };
                    if (b.left < area.left || b.left + b.w > area.right || b.top < area.top || b.top + b.h > area.bottom) return;
                    var hits = 0;
                    for (var k = 0; k < items.length; k++) if (boxHitsCircle(b, items[k].x, items[k].y, r + 1)) hits += 10;
                    var leader = leaderFor(it, b);
                    // A label with no leader must read as its own point's: it
                    // has to be clearly nearer that marker than any other.
                    if (!leader) {
                        var own = boxDist(b, it.x, it.y);
                        for (var q = 0; q < items.length; q++) {
                            if (q !== o.i && boxDist(b, items[q].x, items[q].y) < own + AMBIG) { hits += 10; break; }
                        }
                    }
                    placed.forEach(function (p) {
                        if (boxHitsBox(b, p.box)) hits += 10;
                        if (p.leader && segHitsBox(p.leader, b)) hits += 1;
                        if (leader && segHitsBox(leader, p.box)) hits += 1;
                        if (leader && p.leader && segsCross(leader, p.leader)) hits += 1;
                    });
                    if (leader) {
                        for (var m = 0; m < items.length; m++) {
                            if (m !== o.i && segHitsCircle(leader, items[m].x, items[m].y, r)) hits += 1;
                        }
                    }
                    var cost = RINGS[ri] + dir.pref;
                    if (!hits && cost < bestCost) { best = { box: b, leader: leader }; bestCost = cost; }
                    var fcost = hits * 1000 + cost;
                    if (fcost < fallbackCost) { fallback = { box: b, leader: leader }; fallbackCost = fcost; }
                });
            }
            var pick = best || fallback || { box: { left: it.x + r + 2, top: it.y - it.h / 2, w: it.w, h: it.h }, leader: null };
            placed.push(pick);
            out[o.i] = { left: pick.box.left, top: pick.box.top, w: pick.box.w, h: pick.box.h, leader: pick.leader };
        });
        return out;
    }

    // Exposed for tests (tests/unit/frontend/plum-scatter-labels.test.js).
    window.PlumScatterLabels = { place: placeScatterLabels };

    // Initialize when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
