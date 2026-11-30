/**
 * site-footer.js -- the one footer every page shows (2026-09-28).
 *
 * Before this, 17 pages carried ten hand-copied footers that said different
 * things about the project, and 15 main pages (Workforce, Appointees, Sources,
 * Methodology among them) had no footer at all.
 *
 * Every page now has an empty <footer class="site-footer"></footer> followed by
 * this script, which fills it synchronously. Change the footer HERE, not in the
 * pages. Page-specific notes (a data-currency block, a data-source line) sit
 * just above the footer in the page itself.
 *
 * Markup matches the old common footer (.container > .footer-content >
 * .footer-brand / .footer-text), so pages on the covid-theme stylesheets keep
 * their existing footer look. Pages without that theme get the small fallback
 * style below.
 */
(function () {
    'use strict';

    // Every link here must be a tier-1 page in getPageTier() in api/_helpers.js: the
    // footer is on every page, so a link to a restricted page 403s for the
    // 'user' role. [page not in this copy] ("Data sources") is tier 3 and was removed
    // for that reason on 2026-09-28; /sources.html covers provenance publicly.
    var LINKS = [
        { href: '/sources.html', text: 'Our Methods' },
    ];

    var TEXT =
        'An independent research project documenting changes to federal agency ' +
        'structure and staffing. Not affiliated with any government agency.';

    // Only for pages without the covid-theme stylesheet, which styles footers
    // itself. Low specificity on purpose so the theme always wins.
    var FALLBACK_CSS =
        'body:not(.covid-theme) footer.site-footer{background:#f5f5f4;color:#4a4a4a;' +
        'padding:32px 0;margin-top:48px;font-size:13px;border-top:1px solid #e5e5e5}' +
        'body:not(.covid-theme) footer.site-footer .container{max-width:1200px;margin:0 auto;padding:0 16px}' +
        'body:not(.covid-theme) footer.site-footer .footer-brand{font-size:18px;font-weight:600;color:#1a1a1a;margin-bottom:8px}' +
        'body:not(.covid-theme) footer.site-footer .footer-brand span{color:#c41e3a}' +
        'body:not(.covid-theme) footer.site-footer a{color:#2e5a87}' +
        'footer.site-footer .site-footer-links{margin-top:12px;display:flex;gap:12px;flex-wrap:wrap}';

    function build() {
        var container = document.createElement('div');
        container.className = 'container';

        var content = document.createElement('div');
        content.className = 'footer-content';
        var col = document.createElement('div');

        var brand = document.createElement('div');
        brand.className = 'footer-brand';
        brand.appendChild(document.createTextNode('FO'));
        var rm = document.createElement('span');
        rm.textContent = 'RM';
        brand.appendChild(rm);

        var text = document.createElement('p');
        text.className = 'footer-text';
        text.textContent = TEXT;

        var links = document.createElement('p');
        links.className = 'site-footer-links';
        LINKS.forEach(function (l) {
            var a = document.createElement('a');
            a.href = l.href;
            a.textContent = l.text;
            links.appendChild(a);
        });

        col.appendChild(brand);
        col.appendChild(text);
        col.appendChild(links);
        content.appendChild(col);
        container.appendChild(content);
        return container;
    }

    function render() {
        var footers = document.querySelectorAll('footer.site-footer');
        if (!footers.length) return;
        if (!document.getElementById('site-footer-style')) {
            var style = document.createElement('style');
            style.id = 'site-footer-style';
            style.textContent = FALLBACK_CSS;
            document.head.appendChild(style);
        }
        for (var i = 0; i < footers.length; i++) {
            if (footers[i].childElementCount) continue; // already rendered
            footers[i].appendChild(build());
        }
    }

    // The script tag sits right after the footer, so the footer already exists.
    render();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', render);
    }

})();
