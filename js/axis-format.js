/**
 * Axis tick labels in thousands, without repeated labels (VIZ.22, 2026-09-27).
 *
 * Fifteen chart axes formatted ticks as (v / 1000).toFixed(0) + 'k'. When the
 * ticks sit less than 1,000 apart, several round to the same whole thousand,
 * so the HHS separations drill-down read "0k 0k 0k 1k 1k 1k 1k 1k 2k 2k".
 *
 * Rule here: below 1,000 print the plain number (250, 500); from 1,000 up to
 * 100,000 print thousands with up to two decimals, trailing zeros trimmed
 * (1k, 1.25k, 12.5k); above that, whole thousands (250k). Two ticks at least
 * 10 apart therefore never share a label.
 *
 * Classic script so every page can load it with a plain <script> tag; the
 * ES-module page (federal-charts.js) reads it from window. Also exported for
 * the unit tests.
 */
(function (root) {
    'use strict';

    /**
     * @param {number} v - tick value
     * @param {{suffix?: string, plus?: boolean}} [opts]
     *   suffix: 'k' (default) or 'K', matching the chart's existing style;
     *   plus: prefix positive values with '+', for change axes.
     * @returns {string}
     */
    function formatAxisThousands(v, opts) {
        opts = opts || {};
        var suffix = opts.suffix || 'k';
        var n = Number(v);
        if (!isFinite(n)) return String(v);
        var a = Math.abs(n);
        var sign = n < 0 ? '-' : (opts.plus && n > 0 ? '+' : '');
        if (a < 1000) return sign + String(Math.round(a));
        var decimals = a < 100000 ? 2 : 0;
        var s = (a / 1000).toFixed(decimals);
        if (decimals) s = s.replace(/\.?0+$/, '');
        return sign + s + suffix;
    }

    root.formatAxisThousands = formatAxisThousands;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { formatAxisThousands: formatAxisThousands };
    }
})(typeof window !== 'undefined' ? window : globalThis);
