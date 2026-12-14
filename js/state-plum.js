/**
 * Bureau-Level Plum Book Table + Charts, by department (ticket 3.4/3.4.1)
 * Loads plum_book_current.json and plum_book_comparison.json, and lets the user
 * pick any of the 24 CFO Act agencies from a dropdown (default Agriculture, per
 * REL.tgF.9). The agency list, its order and the display names come from
 * js/shared/cfo-act.js (generated from data/cfo_act_agencies.json); this file
 * keeps no list of its own (plan [internal note, not in this copy], batch B3). The per-agency `organizations` map IS the bureau/subagency
 * (2nd-level) breakdown, so choosing a department drills straight to its bureaus.
 */
(function () {
    'use strict';

    const APPT_TYPES = ['PAS', 'PA', 'CA', 'NA', 'SC', 'TA'];

    // The 24 CFO Act agencies in statutory order, with their display names,
    // from the canonical list (keys match the plum JSON agencies map).
    const CFO_ACT = window.CFO_ACT;
    const AGENCY_ORDER = CFO_ACT.order;
    function agencyName(code) {
        return (CFO_ACT.byKey[code] && CFO_ACT.byKey[code].name) || code;
    }

    let bureauData = [];
    let bureauFilter = '';  // WALK.15: lowercase substring typed into #bureau-search
    let currentSort = { key: 'current', dir: 'desc' };
    // REL.tgF.9: the page opens on Agriculture. Looked up by name so this
    // file still names no agency keys.
    let currentAgency = CFO_ACT.agencies.find(function (a) {
        return a.name === 'Department of Agriculture';
    }).key;
    let currentData = null;   // plum_book_current.json  (retrieved 2026-09-29)
    let compData = null;      // plum_book_comparison.json (carries the Biden baseline)
    let data2025 = null;      // plum_book_2025.json      (Wayback 2025-07-11)
    let vacancyChart = null;  // Chart instances, destroyed on agency switch
    let changesChart = null;

    // Ticket 3.5: time-point toggle. Three snapshots exist: Biden archive
    // (2021-2025), mid-2025 (Wayback 2025-07-11), and current (retrieved 2026-09-29).
    // A comparison is (fromKey -> toKey). The "to" side is always a FULL snapshot
    // (2025 or current) so the table's filled/by_type columns are populated;
    // Biden is baseline-only (org-level total/vacant, no filled/by_type), so it
    // is only ever a "from". Default is the original Biden -> current view.
    // TDY.72 takeaway 5 (2026-08-24): the baseline is labeled by its period, not a
    // person. The reviewer suggested "2024", but compData.biden_archive is a
    // full-tenure (2021-2025) deduplicated union, not a 2024 snapshot, so "2024"
    // would misstate it.
    // DATA.66 (2026-08-26): every snapshot is now unique positions under one
    // status rule, and the archive-derived baseline is the END of the prior
    // term (positions with an incumbent at the end plus listed vacancies), so
    // it is labeled by that date. The archive's full-term union is kept in the
    // comparison file as biden_term_union_positions for reference.
    const SNAP_LABEL = { biden: 'Jan 2025', s2025: 'Jul 2025', current: 'Sep 2026' };
    let compareFrom = 'biden';
    let compareTo = 'current';

    // Ticket 3.4.2: position-level detail, lazy-loaded on first subagency click
    // (the file is ~1.5 MB, only needed on interaction). positionsData caches it;
    // positionsLoading is the in-flight promise so concurrent clicks share one fetch.
    let positionsData = null;
    let positionsLoading = null;

    function loadPositions() {
        if (positionsData) return Promise.resolve(positionsData);
        if (positionsLoading) return positionsLoading;
        positionsLoading = fetch('/data/plum_positions_by_org.json')
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) { positionsData = d; return d; })
            .catch(function () { return null; });
        return positionsLoading;
    }

    // The list is the latest pull whatever comparison the toggle shows,
    // so name its month (the file's as_of) beside the count.
    function positionsAsOf() {
        const a = positionsData && positionsData.as_of;
        const m = a && /^(\d{4})-(\d{2})/.exec(a);
        if (!m) return '';
        const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
            'August', 'September', 'October', 'November', 'December'];
        return ' listed in ' + months[Number(m[2]) - 1] + ' ' + m[1];
    }

    async function init() {
        try {
            const [currentRes, compRes, res2025] = await Promise.all([
                fetch('/data/plum_book_current.json'),
                fetch('/data/plum_book_comparison.json'),
                fetch('/data/plum_book_2025.json').catch(function () { return null; })
            ]);
            currentData = await currentRes.json();
            compData = await compRes.json();
            // 2025 is additive (ticket 3.5); degrade gracefully if absent.
            if (res2025 && res2025.ok) {
                try { data2025 = await res2025.json(); } catch (e) { data2025 = null; }
            }

            populateAgencyDropdown();
            setupTimeToggle();
            renderAgency(currentAgency);
        } catch (err) {
            console.error('Failed to load Plum Book data:', err);
        }
    }

    // Ticket 3.5: normalized org-level snapshot accessor. Returns, for a given
    // snapshot key and agency, a map orgName -> {total, filled, vacant, by_type}.
    // Biden comes from the comparison file (biden_total/biden_vacant only; no
    // filled/by_type at org level), so it is baseline-only. 2025 and current are
    // full snapshots.
    function orgSnapshot(key, code) {
        if (key === 'current') {
            const a = currentData.agencies[code];
            return a ? (a.organizations || {}) : {};
        }
        if (key === 's2025') {
            const a = data2025 && data2025.agencies[code];
            return a ? (a.organizations || {}) : {};
        }
        // biden: derive an org map from the comparison file's biden_* fields.
        const a = compData.agencies[code];
        const out = {};
        if (a && a.organizations) {
            for (const name in a.organizations) {
                const o = a.organizations[name];
                out[name] = {
                    total: o.biden_total || 0,
                    vacant: o.biden_vacant || 0,
                    filled: (o.biden_total || 0) - (o.biden_vacant || 0),
                    by_type: null  // not available at org level for Biden
                };
            }
        }
        return out;
    }

    // Agency-level totals for a snapshot (drives the stat cards).
    function agencyTotals(key, code) {
        if (key === 'current') {
            const a = currentData.agencies[code] || {};
            return { total: a.total_positions || 0, vacant: a.vacant || 0, filled: a.filled || 0 };
        }
        if (key === 's2025') {
            const a = (data2025 && data2025.agencies[code]) || {};
            return { total: a.total_positions || 0, vacant: a.vacant || 0, filled: a.filled || 0 };
        }
        const a = compData.agencies[code] || {};
        const total = a.biden_positions || 0;
        const vacant = a.vacancies_biden || 0;
        return { total: total, vacant: vacant, filled: total - vacant };
    }

    // Which snapshots are available (2025 only if its file loaded).
    function availableSnaps() {
        return data2025 ? ['biden', 's2025', 'current'] : ['biden', 'current'];
    }

    // Ticket 3.4: the agency dropdown. Only lists agencies that actually
    // have data in BOTH files, in statutory order; defaults to Agriculture. Any of
    // the 24 without data is named in the coverage note under the dropdown.
    function populateAgencyDropdown() {
        const sel = document.getElementById('plum-agency-select');
        if (!sel) return;
        const codes = AGENCY_ORDER.filter(function (c) {
            return currentData.agencies[c] && compData.agencies[c];
        });
        if (CFO_ACT.coverageNote) {
            CFO_ACT.coverageNote(document.getElementById('plum-coverage-note'), codes,
                { source: 'the OPM Plum Book export' });
        }
        sel.innerHTML = codes.map(function (c) {
            const a = currentData.agencies[c];
            const n = a && typeof a.total_positions === 'number' ? ' (' + a.total_positions.toLocaleString() + ')' : '';
            const selAttr = c === currentAgency ? ' selected' : '';
            return '<option value="' + c + '"' + selAttr + '>' + agencyName(c) + n + '</option>';
        }).join('');
        sel.addEventListener('change', function () {
            currentAgency = sel.value;
            renderAgency(currentAgency);
        });
    }

    // Ticket 3.5: wire the Biden/2025/2026 comparison toggle. If the 2025 file
    // did not load, disable the two options that need it (the default
    // Biden-vs-2026 still works), so the control never lies about coverage.
    function setupTimeToggle() {
        const btns = document.querySelectorAll('.plum-cmp-btn');
        const has2025 = !!data2025;
        btns.forEach(function (btn) {
            const from = btn.getAttribute('data-from');
            const to = btn.getAttribute('data-to');
            const needs2025 = (from === 's2025' || to === 's2025');
            if (needs2025 && !has2025) {
                btn.disabled = true;
                btn.title = '2025 snapshot unavailable';
                btn.style.opacity = '0.4';
                return;
            }
            if (from === compareFrom && to === compareTo) btn.classList.add('active');
            btn.addEventListener('click', function () {
                compareFrom = from;
                compareTo = to;
                btns.forEach(function (b) { b.classList.remove('active'); });
                btn.classList.add('active');
                renderAgency(currentAgency);
            });
        });
    }

    // Relabel the two dynamic table headers to name the compared snapshots.
    function updateTableHeaders() {
        const thCur = document.getElementById('th-current');
        const thBid = document.getElementById('th-biden');
        // Preserve any sort arrow suffix already appended.
        function setLabel(th, text) {
            if (!th) return;
            const arrow = / [▲▼]$/.test(th.textContent) ? th.textContent.slice(-2) : '';
            th.textContent = text + arrow;
        }
        setLabel(thCur, SNAP_LABEL[compareTo]);
        setLabel(thBid, SNAP_LABEL[compareFrom]);
    }

    // Build bureauData + stats + table + charts for one department.
    function renderAgency(code) {
        if (!currentData.agencies[code] || !compData.agencies[code]) {
            console.warn('No Plum data for agency', code);
            return;
        }

        // Ticket 3.5: diff the selected time points. The "to" side is a full
        // snapshot (2025 or current) -> supplies filled/by_type; the "from" side
        // is the baseline -> supplies its total/vacant.
        const toOrgs = orgSnapshot(compareTo, code);
        const fromOrgs = orgSnapshot(compareFrom, code);
        const allBureaus = new Set([...Object.keys(toOrgs), ...Object.keys(fromOrgs)]);

        bureauData = [];
        for (const name of allBureaus) {
            const to = toOrgs[name] || { total: 0, filled: 0, vacant: 0, by_type: {} };
            const from = fromOrgs[name] || { total: 0, filled: 0, vacant: 0, by_type: null };

            // Skip if zero in both time points
            if ((to.total || 0) === 0 && (from.total || 0) === 0) continue;

            const bt = to.by_type || {};
            bureauData.push({
                name: name,
                current: to.total,          // "current" = the TO snapshot (later)
                filled: to.filled,
                vacant: to.vacant,
                vacancy_pct: to.total > 0 ? (to.vacant / to.total * 100) : 0,
                biden: from.total || 0,     // "biden" column = the FROM snapshot (earlier)
                biden_vacant: from.vacant || 0,
                net_change: (to.total || 0) - (from.total || 0),
                pas: bt.PAS || 0,
                pa: bt.PA || 0,
                ca: bt.CA || 0,
                na: bt.NA || 0,
                sc: bt.SC || 0,
                ta: bt.TA || 0
            });
        }

        updateHeader(code);
        renderStats(code);
        renderTable();
        setupSorting();
        setupSearch();
        renderVacancyChart();
        renderChangesChart();

        // REL.tgF.10 and REL.tgF.11: no source link
        // on the Vacancy Rates or Position Changes charts; the description
        // under the title names the sources.
    }

    // Ticket 3.4: keep the hero title/subtitle in sync with the chosen dept.
    function updateHeader(code) {
        const curAgency = currentData.agencies[code] || {};
        const name = agencyName(code);
        const title = document.getElementById('plum-title');
        const subtitle = document.getElementById('plum-subtitle');
        if (title) title.textContent = name + ': Bureau-Level Plum Book Data';
        if (subtitle) {
            const nBureaus = curAgency.organizations ? Object.keys(curAgency.organizations).length : 0;
            subtitle.textContent = 'Political and career appointment positions across '
                + nBureaus + ' ' + name + ' bureaus, comparing ' + SNAP_LABEL[compareFrom]
                + ' and ' + SNAP_LABEL[compareTo] + ', from OPM’s Executive & Schedule C System. '
                + 'The current (2026) figures are as retrieved September 29, 2026; the 2025 figures are '
                + 'from an Internet Archive capture. The ESCS PLUM directory is a live system, so '
                + 'these reflect when each snapshot was taken, not OPM-stamped snapshot dates.';
        }
    }

    function renderStats(code) {
        // Ticket 3.5: stat cards reflect the selected TO snapshot, with the FROM
        // snapshot's total in the comparison card (relabeled per the toggle).
        const to = agencyTotals(compareTo, code);
        const from = agencyTotals(compareFrom, code);
        const total = to.total;
        const vacant = to.vacant;
        const vacRate = total > 0 ? (vacant / total * 100).toFixed(1) : '0';

        // TDY.72 takeaway 4 (2026-08-24): lead with FILLED positions, not the
        // listed total, because PLUM keeps listing some vacated positions that no
        // longer exist; the listed total appears in the label so nothing is hidden.
        document.getElementById('stat-total').textContent = to.filled.toLocaleString();
        const totalLabel = document.getElementById('stat-total-label');
        // VQA 2026-08-26: cards 1-3 follow the TO snapshot, so they carry its
        // date; "Currently" was wrong whenever the toggle pointed at Jul 2025.
        if (totalLabel) totalLabel.textContent = SNAP_LABEL[compareTo] + ' filled (of ' + total.toLocaleString() + ' listed)';
        const vacantLabel = document.getElementById('stat-vacant-label');
        if (vacantLabel) vacantLabel.textContent = 'Vacant, ' + SNAP_LABEL[compareTo];
        const rateLabel = document.getElementById('stat-vacancy-rate-label');
        if (rateLabel) rateLabel.textContent = 'Vacancy rate, ' + SNAP_LABEL[compareTo];
        document.getElementById('stat-vacant').textContent = vacant.toLocaleString();
        document.getElementById('stat-vacancy-rate').textContent = vacRate + '%';
        // DATA.66: all three snapshots now carry filled/vacant on the same rule.
        const bidenLabel = document.getElementById('stat-biden-label');
        document.getElementById('stat-biden').textContent = from.filled.toLocaleString();
        if (bidenLabel) bidenLabel.textContent = SNAP_LABEL[compareFrom] + ' filled (of ' + from.total.toLocaleString() + ' listed)';

        // TDY.71 (fbk.28): date the data under the Full Bureau Summary, from the
        // data file's own as_of field so it can never go stale by hand.
        const asofNote = document.getElementById('plum-asof-note');
        if (asofNote && currentData && currentData.as_of) {
            asofNote.textContent = 'Data as of ' + currentData.as_of
                + ' (the date this site retrieved OPM’s live PLUM export; OPM updates it continuously).';
        }
    }

    function renderTable() {
        updateTableHeaders(); // ticket 3.5: keep the To/From column labels current
        // WALK.15: apply the inline search filter before sorting so both the rows
        // and the TOTAL row reflect what the user is looking at. Empty filter =
        // every bureau (unchanged behavior).
        const filtered = bureauFilter
            ? bureauData.filter(b => (b.name || '').toLowerCase().includes(bureauFilter))
            : bureauData;
        const sorted = [...filtered].sort((a, b) => {
            const key = currentSort.key;
            const dir = currentSort.dir === 'asc' ? 1 : -1;
            if (key === 'name') {
                return dir * a.name.localeCompare(b.name);
            }
            return dir * ((a[key] || 0) - (b[key] || 0));
        });
        updateSearchCount(sorted.length);

        const tbody = document.getElementById('bureau-tbody');
        tbody.innerHTML = '';

        // Totals row
        const totals = {
            current: 0, filled: 0, vacant: 0, biden: 0, net_change: 0,
            pas: 0, pa: 0, ca: 0, na: 0, sc: 0, ta: 0
        };

        for (const b of sorted) {
            const tr = document.createElement('tr');
            tr.style.borderBottom = '1px solid #e5e7eb';
            tr.style.cursor = 'pointer';  // 3.4.2: clickable to expand positions
            // WALK.13: make the row read as clickable. On hover, tint the row AND
            // grow/darken the caret so the expand affordance is felt, not just
            // stated in the prose hint above the table.
            tr.onmouseenter = () => {
                tr.style.background = '#eff6ff';
                const c = tr.querySelector('.bureau-caret');
                if (c) { c.style.transform = 'scale(1.25)'; c.style.color = '#1d4ed8'; }
            };
            tr.onmouseleave = () => {
                tr.style.background = '';
                const c = tr.querySelector('.bureau-caret');
                if (c) { c.style.transform = ''; c.style.color = '#2563eb'; }
            };

            const vacColor = b.vacancy_pct > 50 ? '#dc2626' : b.vacancy_pct > 25 ? '#ea580c' : '#475569';
            const chgColor = b.net_change > 0 ? '#059669' : b.net_change < 0 ? '#dc2626' : '#475569';
            const chgPrefix = b.net_change > 0 ? '+' : '';

            // WALK.14: show the full bureau name. The old code chopped anything
            // over 50 chars to 47 + "...", which hid the tail of 147 of the 724
            // org names (up to 128 chars). Instead of truncating, let the name
            // wrap within a bounded-width first column so the full text uses the
            // vertical room the row already has; the numeric columns keep their
            // widths. title= stays for a quick hover of the whole string.
            // WALK.13: the caret is the clickability cue, so make it bigger and
            // color it the site's interactive blue (was a small muted gray that
            // did not read as "click me"). It still flips right->down on expand.
            tr.innerHTML = `
                <td style="padding: 6px 10px; max-width: 320px; white-space: normal; word-break: break-word;" title="${b.name}"><span class="bureau-caret" style="color:#2563eb; display:inline-block; width:16px; font-size:15px; vertical-align:middle; transition:transform 0.12s ease, color 0.12s ease;">&#9656;</span>${escapeHtml(b.name)}</td>
                <td style="text-align: right; padding: 6px 10px; font-weight: 600;">${b.current}</td>
                <td style="text-align: right; padding: 6px 10px;">${b.filled}</td>
                <td style="text-align: right; padding: 6px 10px; color: ${b.vacant > 0 ? '#dc2626' : '#475569'};">${b.vacant || ''}</td>
                <td style="text-align: right; padding: 6px 10px; color: ${vacColor};">${b.current > 0 ? b.vacancy_pct.toFixed(0) + '%' : ''}</td>
                <td style="text-align: right; padding: 6px 10px; color: #64748b;">${b.biden || ''}</td>
                <td style="text-align: right; padding: 6px 10px; color: ${chgColor}; font-weight: 600;">${b.net_change !== 0 ? chgPrefix + b.net_change : ''}</td>
                <td style="text-align: right; padding: 6px 10px; color: #7c3aed;">${b.pas || ''}</td>
                <td style="text-align: right; padding: 6px 10px; color: #7c3aed;">${b.pa || ''}</td>
                <td style="text-align: right; padding: 6px 10px; color: #2563eb;">${b.ca || ''}</td>
                <td style="text-align: right; padding: 6px 10px; color: #2563eb;">${b.na || ''}</td>
                <td style="text-align: right; padding: 6px 10px; color: #059669;">${b.sc || ''}</td>
                <td style="text-align: right; padding: 6px 10px; color: #059669;">${b.ta || ''}</td>
            `;
            // Ticket 3.4.2: click a bureau row to expand its position list.
            // The row is an interactive control, so it must be reachable and
            // operable without a mouse (VQA H1): 86 rows here were click-only.
            const bureauName = b.name;
            tr.setAttribute('tabindex', '0');
            tr.setAttribute('role', 'button');
            tr.setAttribute('aria-expanded', 'false');
            tr.setAttribute('aria-label', bureauName + ', show positions');
            tr.addEventListener('click', function () { toggleBureauPositions(tr, bureauName); });
            tr.addEventListener('keydown', function (e) {
                if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
                    e.preventDefault(); // Space would otherwise scroll the page
                    toggleBureauPositions(tr, bureauName);
                }
            });
            tbody.appendChild(tr);

            // Accumulate totals
            for (const k of Object.keys(totals)) {
                totals[k] += b[k] || 0;
            }
        }

        // WALK.15: with an active filter that matches nothing, show a clear
        // "no matches" row instead of a TOTAL (0 bureaus) row reading as real data.
        if (sorted.length === 0) {
            const emptyTr = document.createElement('tr');
            const emptyTd = document.createElement('td');
            emptyTd.colSpan = 13;
            emptyTd.style.cssText = 'padding: 14px 10px; text-align: center; color: #6b7280; font-size: 13px;';
            emptyTd.textContent = 'No bureaus match "' + bureauFilter + '".';
            emptyTr.appendChild(emptyTd);
            tbody.appendChild(emptyTr);
            return;
        }

        // Totals row
        const totalVacPct = totals.current > 0 ? (totals.vacant / totals.current * 100).toFixed(0) : '0';
        const totalChgColor = totals.net_change > 0 ? '#059669' : totals.net_change < 0 ? '#dc2626' : '#475569';
        const totalChgPrefix = totals.net_change > 0 ? '+' : '';
        const totalTr = document.createElement('tr');
        totalTr.style.borderTop = '2px solid #1e293b';
        totalTr.style.fontWeight = '700';
        totalTr.style.background = '#f1f5f9';
        totalTr.innerHTML = `
            <td style="padding: 8px 10px;">TOTAL (${sorted.length} bureaus)</td>
            <td style="text-align: right; padding: 8px 10px;">${totals.current}</td>
            <td style="text-align: right; padding: 8px 10px;">${totals.filled}</td>
            <td style="text-align: right; padding: 8px 10px; color: #dc2626;">${totals.vacant}</td>
            <td style="text-align: right; padding: 8px 10px; color: #dc2626;">${totalVacPct}%</td>
            <td style="text-align: right; padding: 8px 10px; color: #64748b;">${totals.biden}</td>
            <td style="text-align: right; padding: 8px 10px; color: ${totalChgColor};">${totalChgPrefix}${totals.net_change}</td>
            <td style="text-align: right; padding: 8px 10px; color: #7c3aed;">${totals.pas}</td>
            <td style="text-align: right; padding: 8px 10px; color: #7c3aed;">${totals.pa}</td>
            <td style="text-align: right; padding: 8px 10px; color: #2563eb;">${totals.ca}</td>
            <td style="text-align: right; padding: 8px 10px; color: #2563eb;">${totals.na}</td>
            <td style="text-align: right; padding: 8px 10px; color: #059669;">${totals.sc}</td>
            <td style="text-align: right; padding: 8px 10px; color: #059669;">${totals.ta}</td>
        `;
        tbody.appendChild(totalTr);
    }

    // Ticket 3.4.2: toggle a detail row under a clicked bureau showing its
    // individual positions (title + filled/vacant, color-coded). Lazy-loads the
    // ~1.5 MB position file on first use.
    function toggleBureauPositions(rowEl, bureauName) {
        const caret = rowEl.querySelector('.bureau-caret');
        // If a detail row already follows this bureau row, collapse it.
        const next = rowEl.nextElementSibling;
        if (next && next.classList.contains('bureau-detail-row')) {
            next.remove();
            if (caret) caret.innerHTML = '&#9656;'; // right-pointing
            rowEl.setAttribute('aria-expanded', 'false');
            rowEl.setAttribute('aria-label', bureauName + ', show positions');
            return;
        }

        const detail = document.createElement('tr');
        detail.className = 'bureau-detail-row';
        const td = document.createElement('td');
        td.colSpan = 13;
        td.style.cssText = 'padding: 10px 16px 14px 30px; background: #f8fafc; border-bottom: 1px solid #e5e7eb;';
        td.innerHTML = '<span style="color:#6b7280; font-size:12px;">Loading positions...</span>';
        detail.appendChild(td);
        rowEl.parentNode.insertBefore(detail, rowEl.nextSibling);
        if (caret) caret.innerHTML = '&#9662;'; // down-pointing
        rowEl.setAttribute('aria-expanded', 'true');
        rowEl.setAttribute('aria-label', bureauName + ', hide positions');

        loadPositions().then(function (data) {
            // Distinguish "the fetch failed" from "this bureau genuinely has no
            // current positions". Collapsing the two would report a load error
            // as a substantive finding about the data, which is a lie the user
            // has no way to detect.
            if (!data || !data.agencies) {
                td.innerHTML = '<span style="color:#b91c1c; font-size:12px;">Could not load the position list. Try again, or reload the page.</span>';
                return;
            }
            const orgs = data.agencies[currentAgency];
            const org = orgs && orgs[bureauName];
            if (!org || !org.positions || !org.positions.length) {
                // Bureaus present only in the Biden era (zero current positions)
                // have nothing current to list; say so accurately.
                td.innerHTML = '<span style="color:#6b7280; font-size:12px;">No current positions in this bureau (it appears only in the Jan 2025 baseline).</span>';
                return;
            }
            td.innerHTML = renderPositionList(bureauName, org);
        });
    }

    function escapeHtml(s) {
        const d = document.createElement('div');
        d.textContent = s == null ? '' : String(s);
        return d.innerHTML;
    }

    function renderPositionList(bureauName, org) {
        const chips = org.positions.map(function (p) {
            const vacant = p.status === 'Vacant';
            const filled = p.status === 'Filled';
            const dot = vacant ? '#dc2626' : (filled ? '#059669' : '#9ca3af');
            const bg = vacant ? '#fef2f2' : (filled ? '#f0fdf4' : '#f3f4f6');
            const border = vacant ? '#fecaca' : (filled ? '#bbf7d0' : '#e5e7eb');
            // Filled vs vacant is the headline fact on this page, so it must not
            // ride on the dot color alone: unreadable in grayscale, in a
            // screenshot, or to a red/green-deficient reader. Carry it as text
            // and in the aria-label; the dot stays as reinforcement.
            const statusText = vacant ? 'Vacant' : (filled ? 'Filled' : (p.status || 'Unknown'));
            const statusColor = vacant ? '#b91c1c' : (filled ? '#047857' : '#6b7280');
            return '<div role="listitem" aria-label="' + escapeHtml(p.title) + ', ' + escapeHtml(statusText)
                + '" style="display:flex; align-items:center; gap:8px; padding:4px 10px; background:' + bg
                + '; border:1px solid ' + border + '; border-radius:6px;">'
                + '<span aria-hidden="true" style="width:8px; height:8px; border-radius:50%; background:' + dot + '; flex:none;"></span>'
                + '<span style="font-size:12px; color:#1f2937;">' + escapeHtml(p.title) + '</span>'
                + '<span style="font-size:11px; font-weight:600; color:' + statusColor + '; margin-left:auto; flex:none;">'
                + escapeHtml(statusText) + '</span>'
                + '<span style="font-size:11px; color:#9ca3af; flex:none;">' + escapeHtml(p.type) + '</span>'
                + '</div>';
        }).join('');

        return '<div style="font-size:12px; color:#374151; margin-bottom:8px; font-weight:600;">'
            + escapeHtml(bureauName) + ' &mdash; ' + org.total + ' positions' + positionsAsOf() + ' ('
            + '<span style="color:#059669;">' + org.filled + ' filled</span>, '
            + '<span style="color:#dc2626;">' + org.vacant + ' vacant</span>)'
            + '</div>'
            // Cap the height rather than the count (VQA H3): the largest bureau
            // renders 280 chips, which at desktop width is a wall ~70 rows tall
            // that pushes the remaining 85 bureaus far below the fold with no
            // indication of where the detail ends. A scroll container keeps every
            // position reachable while bounding what it displaces.
            + '<div role="list" style="display:grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); '
            + 'gap:6px; max-height:320px; overflow-y:auto; padding-right:4px;">'
            + chips + '</div>'
            + (org.positions.length > 12
                ? '<div style="font-size:11px; color:#6b7280; margin-top:6px;">Scroll within this panel to see all '
                    + org.positions.length + ' positions.</div>'
                : '');
    }

    // WALK.15: report how many bureaus the current filter shows, next to the
    // search box. Silent when nothing is typed (the TOTAL row already carries
    // the full count), so the status only speaks when it adds information.
    function updateSearchCount(shown) {
        const el = document.getElementById('bureau-search-count');
        if (!el) return;
        if (!bureauFilter) { el.textContent = ''; return; }
        const total = bureauData.length;
        el.textContent = shown + ' of ' + total + ' bureau' + (total === 1 ? '' : 's');
    }

    let searchWired = false;
    function setupSearch() {
        // Wire the input once; the agency switch re-runs this render path, and a
        // fresh listener each time would stack duplicates on the same element.
        if (searchWired) return;
        const input = document.getElementById('bureau-search');
        if (!input) return;
        searchWired = true;
        input.addEventListener('input', function () {
            bureauFilter = input.value.trim().toLowerCase();
            renderTable();
        });
    }

    let sortingWired = false;
    function setupSorting() {
        // Wire the sort handlers once; re-calling on every agency switch would
        // stack duplicate listeners on the same <th> elements.
        if (sortingWired) return;
        sortingWired = true;
        document.querySelectorAll('#bureau-table th[data-sort]').forEach(th => {
            th.addEventListener('click', () => {
                const key = th.dataset.sort;
                if (currentSort.key === key) {
                    currentSort.dir = currentSort.dir === 'asc' ? 'desc' : 'asc';
                } else {
                    currentSort.key = key;
                    currentSort.dir = key === 'name' ? 'asc' : 'desc';
                }
                // Update sort indicators
                document.querySelectorAll('#bureau-table th[data-sort]').forEach(h => {
                    h.textContent = h.textContent.replace(/ [▲▼]$/, '');
                });
                th.textContent += currentSort.dir === 'asc' ? ' ▲' : ' ▼';
                renderTable();
            });
        });
    }

    function renderVacancyChart() {
        const filtered = bureauData
            .filter(b => b.current >= 5)
            .sort((a, b) => b.vacancy_pct - a.vacancy_pct);

        // An agency with nothing to plot must not leave the previous
        // agency's chart on screen.
        if (!filtered.length) {
            if (vacancyChart) { vacancyChart.destroy(); vacancyChart = null; }
            return;
        }

        const ctx = document.getElementById('vacancy-chart');
        if (!ctx) return;

        // WALK.10: labels were chopped at 35 chars, so the tail of long bureau
        // names was invisible unless you hovered. Drop common leading boilerplate
        // to save width, then allow a longer label before any ellipsis so the
        // distinguishing part of the name is readable at rest.
        const labels = filtered.map(b => {
            let name = b.name
                .replace(/^BUREAU OF /, '')
                .replace(/^OFFICE OF (THE )?/, '')
                .replace(/^UNDER SECRETARY FOR /, 'U/S ');
            if (name.length > 60) name = name.substring(0, 57) + '...';
            return name;
        });

        // VQA 2026-08-26: size the wrapper to the row count and never skip a
        // label (the canvas max-height let Chart.js drop every other bureau).
        ctx.style.maxHeight = 'none';
        ctx.parentElement.style.height = Math.max(300, filtered.length * 22) + 'px';

        // WALK.10: the vacancy value used to appear only in the hover tooltip.
        // Draw it at the end of each bar so the number reads without a mouseover.
        // Inline plugin (no external dependency; Chart.js core only).
        const valueLabelPlugin = {
            id: 'vacancyValueLabels',
            afterDatasetsDraw(chart) {
                const { ctx: c } = chart;
                const meta = chart.getDatasetMeta(0);
                c.save();
                c.font = '11px Inter, -apple-system, sans-serif';
                c.fillStyle = '#334155';
                c.textBaseline = 'middle';
                meta.data.forEach((bar, i) => {
                    const v = filtered[i].vacancy_pct;
                    const text = v.toFixed(0) + '%';
                    // Put the label just past the bar end; if the bar runs to the
                    // right edge, tuck the label inside so it never clips.
                    const nearEdge = bar.x > chart.chartArea.right - 34;
                    c.textAlign = nearEdge ? 'right' : 'left';
                    c.fillStyle = nearEdge ? '#ffffff' : '#334155';
                    const x = nearEdge ? bar.x - 6 : bar.x + 6;
                    c.fillText(text, x, bar.y);
                });
                c.restore();
            }
        };

        if (vacancyChart) vacancyChart.destroy();
        vacancyChart = new Chart(ctx, {
            type: 'bar',
            plugins: [valueLabelPlugin],
            data: {
                labels: labels,
                datasets: [{
                    label: 'Vacancy %',
                    data: filtered.map(b => b.vacancy_pct),
                    // WALK.11: the bars used to be colored by vacancy tier
                    // (>50% red, >25% orange, else blue). That color carried no
                    // information the bar length did not already carry (the bars
                    // are sorted by vacancy rate, so the tier is obvious from
                    // position and length), so the palette was decorative noise.
                    // One flat color; the axis and the on-bar value do the work.
                    backgroundColor: '#0284c7',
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
                            label: (ctx) => {
                                const b = filtered[ctx.dataIndex];
                                return `${b.vacancy_pct.toFixed(1)}% (${b.vacant} of ${b.current})`;
                            }
                        }
                    }
                },
                // VQA 2026-08-26: the provenance badge sits inside the top-right
                // of the plot; give the first bar room so it is never covered.
                layout: { padding: { top: 30 } },
                scales: {
                    x: {
                        beginAtZero: true,
                        max: 100,
                        title: { display: true, text: 'Vacancy Rate (%)' },
                        ticks: { callback: v => v + '%' }
                    },
                    y: {
                        ticks: { font: { size: 11 }, autoSkip: false }
                    }
                }
            }
        });
    }

    function renderChangesChart() {
        // Ticket 3.5: heading names the compared snapshots.
        const heading = document.getElementById('changes-heading');
        if (heading) heading.textContent = 'Position Changes: ' + SNAP_LABEL[compareFrom] + ' vs. ' + SNAP_LABEL[compareTo];

        const filtered = bureauData
            .filter(b => b.net_change !== 0)
            .sort((a, b) => b.net_change - a.net_change);

        // Same as the vacancy chart: clear the previous agency's chart.
        if (!filtered.length) {
            if (changesChart) { changesChart.destroy(); changesChart = null; }
            return;
        }

        const ctx = document.getElementById('changes-chart');
        if (!ctx) return;

        // TDY.74 item 1 (2026-08-27): tail-truncation at 35 chars made twenty
        // Defense rows all read "ASSISTANT SECRETARY OF DEFENSE (...". Abbreviate
        // the shared prefixes so the distinguishing parenthetical survives, and
        // allow 60 chars like the vacancy chart.
        const labels = filtered.map(b => {
            let name = b.name
                .replace(/^BUREAU OF /, '')
                .replace(/^OFFICE OF (THE )?/, '')
                .replace(/^UNDER SECRETARY FOR /, 'U/S ')
                .replace(/^ASSISTANT TO THE SECRETARY OF DEFENSE/, 'ATSD')
                .replace(/^ASSISTANT SECRETARY OF DEFENSE/, 'ASD')
                .replace(/^UNDER SECRETARY OF DEFENSE/, 'USD')
                .replace(/^DEPUTY UNDER SECRETARY OF DEFENSE/, 'DUSD');
            if (name.length > 60) name = name.substring(0, 57) + '...';
            return name;
        });

        // TDY.70 (widget feedback 2026-08-13): the canvas carried an inline
        // max-height of 600px, so an agency with many changed bureaus (DoD has
        // 90+) was squeezed into 600px and Chart.js auto-skipped two of every
        // three labels; the labels that survived sat beside other bureaus' bars.
        // Size the wrapper to the row count (Chart.js responsive mode sizes the
        // canvas from its parent) and never skip a label.
        const rowH = Math.max(400, filtered.length * 20);
        ctx.style.maxHeight = 'none';
        ctx.parentElement.style.height = rowH + 'px';

        if (changesChart) changesChart.destroy();
        changesChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Net Change',
                    data: filtered.map(b => b.net_change),
                    backgroundColor: filtered.map(b =>
                        b.net_change > 0 ? '#059669' : '#dc2626'
                    ),
                    borderRadius: 3
                }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                layout: { padding: { top: 30 } },  // VQA 2026-08-26: clear the provenance badge
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: (ctx) => {
                                const b = filtered[ctx.dataIndex];
                                const prefix = b.net_change > 0 ? '+' : '';
                                return `${prefix}${b.net_change} (${SNAP_LABEL[compareFrom]}: ${b.biden} → ${SNAP_LABEL[compareTo]}: ${b.current})`;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Net Change in Positions' }
                    },
                    y: {
                        ticks: { font: { size: 11 }, autoSkip: false }
                    }
                }
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
