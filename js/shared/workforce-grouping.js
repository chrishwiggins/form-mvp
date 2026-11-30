/**
 * Landing workforce chart grouping (NEXT item 69, plan B1 in
 * [internal note, not in this copy]).
 *
 * The PIs decided on Oct 9 2026 that the Federal Overview workforce chart is
 * labeled "24 CFO Act agencies and select independent agencies", that each CFO
 * Act agency keeps its own entry, and that the agencies outside the CFO Act
 * appear as ONE "Other agencies" entry. data/federal_workforce.json keeps one
 * row per agency (each with `cfo_act_key`, null outside the CFO Act, set by
 * scripts/build_federal_workforce.py from data/cfo_act_agencies.json); this
 * file folds the non-CFO rows together for display, so the headline totals
 * are unchanged by the grouping.
 *
 * Classic script: sets window.WorkforceGrouping (and module.exports for tests).
 */
(function (root) {
    'use strict';

    var OTHER_LABEL = 'Other agencies';
    var OTHER_CATEGORY = 'Other agencies';

    // Same buckets as severity_bucket() in scripts/build_federal_workforce.py.
    function severityBucket(pct) {
        if (pct >= 0) return 'Increase';
        var drop = -pct;
        if (drop > 30) return '>30% Decrease';
        if (drop >= 20) return '20-30% Decrease';
        if (drop >= 10) return '10-20% Decrease';
        if (drop >= 5) return '5-10% Decrease';
        return '<5% Decrease';
    }

    var SEVERITY_ORDER = ['>30% Decrease', '20-30% Decrease', '10-20% Decrease',
        '5-10% Decrease', '<5% Decrease', 'Increase'];

    function round2(x) { return Math.round(x * 100) / 100; }

    function isCfoAct(row) { return !!row.cfo_act_key; }

    /**
     * CFO Act rows unchanged, plus one "Other agencies" row summing every row
     * outside the CFO Act. `members` lists the folded agencies' names.
     */
    function groupOtherAgencies(agencies) {
        var cfo = agencies.filter(isCfoAct);
        var others = agencies.filter(function (a) { return !isCfoAct(a); });
        if (others.length === 0) return cfo.slice();
        var sept = others.reduce(function (s, a) { return s + a.jan_2025; }, 0);
        var may = others.reduce(function (s, a) { return s + a.current; }, 0);
        var change = may - sept;
        var pct = sept ? round2(change / sept * 100) : 0;
        var other = {
            id: 'other-agencies',
            department: OTHER_LABEL,
            jan_2025: sept,
            current: may,
            change: change,
            percent_change: pct,
            category: OTHER_CATEGORY,
            severity: severityBucket(pct),
            cfo_act_key: null,
            is_other: true,
            members: others.map(function (a) { return a.department; })
        };
        return cfo.concat([other]);
    }

    /** Category totals over grouped rows (same shape as the JSON's `categories`). */
    function buildCategories(rows) {
        var names = [];
        rows.forEach(function (a) { if (names.indexOf(a.category) === -1) names.push(a.category); });
        return names.map(function (name) {
            var m = rows.filter(function (a) { return a.category === name; });
            var tb = m.reduce(function (s, a) { return s + a.jan_2025; }, 0);
            var tc = m.reduce(function (s, a) { return s + a.current; }, 0);
            return {
                name: name,
                agencies: m.length,
                total_jan_2025: tb,
                total_current: tc,
                total_change: tc - tb,
                percent_change: tb ? round2((tc - tb) / tb * 100) : 0
            };
        }).sort(function (a, b) { return a.percent_change - b.percent_change; });
    }

    /** Severity counts over grouped rows (same shape as the JSON's `severity_levels`). */
    function buildSeverityLevels(rows) {
        return SEVERITY_ORDER.map(function (level) {
            var m = rows.filter(function (a) { return a.severity === level; });
            return { level: level, count: m.length, agencies: m.map(function (a) { return a.department; }) };
        }).filter(function (l) { return l.count > 0; });
    }

    /** Tooltip/caption lines naming what the Other entry combines. */
    function otherMembersLines(row) {
        if (!row || !row.is_other || !row.members) return [];
        return ['Combines ' + row.members.length + ' select independent agencies:']
            .concat(row.members.map(function (n) { return '  ' + n; }));
    }

    var api = {
        OTHER_LABEL: OTHER_LABEL,
        OTHER_CATEGORY: OTHER_CATEGORY,
        severityBucket: severityBucket,
        groupOtherAgencies: groupOtherAgencies,
        buildCategories: buildCategories,
        buildSeverityLevels: buildSeverityLevels,
        otherMembersLines: otherMembersLines
    };
    root.WorkforceGrouping = api;
    if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
})(typeof window !== 'undefined' ? window : globalThis);
