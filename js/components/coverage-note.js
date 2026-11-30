/**
 * coverage-note.js -- the one sentence a chart or table shows when it covers
 * fewer than the 24 CFO Act agencies (plan: [internal note, not in this copy], section 3).
 *
 * Load AFTER js/shared/cfo-act.js. Usage:
 *
 *     CFO_ACT.coverageNote(el, presentKeys, { source: 'the OPM FedScope cube' });
 *
 * presentKeys is whatever the data actually contains: agency keys ('state',
 * 'dhs') or FedScope codes ('ST', 'HS', 'AR'), mixed freely; anything outside
 * the 24 is ignored. The missing set is computed here at runtime, never typed
 * into a page, so the note cannot drift from the data. When all 24 are
 * present the element is emptied and hidden. Text only (textContent), so it
 * is safe under the site CSP and with any data.
 *
 * Returns the list of missing agency keys (empty when complete).
 */
(function (root) {
    'use strict';

    var CFO_ACT = root.CFO_ACT;
    if (!CFO_ACT || !CFO_ACT.order) {
        if (root.console) root.console.error('coverage-note.js: load js/shared/cfo-act.js first');
        return;
    }

    function toKey(k) {
        if (k == null) return null;
        var s = String(k);
        if (CFO_ACT.byKey[s]) return s;
        if (CFO_ACT.byFedscope[s]) return CFO_ACT.byFedscope[s];
        return null;
    }

    function joinNames(names) {
        if (names.length <= 1) return names.join('');
        if (names.length === 2) return names[0] + ' and ' + names[1];
        return names.slice(0, -1).join(', ') + ', and ' + names[names.length - 1];
    }

    function missingKeys(presentKeys) {
        var present = {};
        (presentKeys || []).forEach(function (k) {
            var key = toKey(k);
            if (key) present[key] = true;
        });
        return CFO_ACT.order.filter(function (key) { return !present[key]; });
    }

    function noteText(missing, opts) {
        var total = CFO_ACT.order.length;
        var shown = total - missing.length;
        var names = missing.map(function (key) { return CFO_ACT.byKey[key].short; });
        var where = opts && opts.source ? ' in ' + opts.source : ' in this source';
        return 'Shows ' + shown + ' of ' + total + ' CFO Act agencies. Not' + where +
            ' yet: ' + joinNames(names) + '.';
    }

    function coverageNote(el, presentKeys, opts) {
        var missing = missingKeys(presentKeys);
        if (!el) return missing;
        if (el.classList && el.classList.add) el.classList.add('coverage-note');
        if (missing.length === 0) {
            el.textContent = '';
            el.hidden = true;
            return missing;
        }
        el.textContent = noteText(missing, opts || {});
        el.hidden = false;
        if (el.setAttribute) el.setAttribute('data-missing', missing.join(' '));
        return missing;
    }

    CFO_ACT.coverageNote = coverageNote;
    CFO_ACT.coverageMissing = missingKeys;
    CFO_ACT.coverageText = function (presentKeys, opts) {
        var missing = missingKeys(presentKeys);
        return missing.length ? noteText(missing, opts || {}) : '';
    };
})(typeof window !== 'undefined' ? window : globalThis);
