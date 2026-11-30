/**
 * site-header.js -- the one header (top bar, main menu, section menu) that
 * every standard page shows (2026-09-29).
 *
 * Before this, the header was copied by hand into each page, so the section
 * menus drifted: two versions of the Federal Overview row, three of the
 * Performance Data row, and oig-search highlighted two sections at once. Each
 * page now has an empty <header class="site-header"></header> followed by this
 * script, which fills it synchronously. Change the menu HERE, not in pages.
 *
 * Which item is highlighted comes from the page's own path (Cloudflare serves
 * /foo.html as /foo, so both forms match). Role-based hiding is unchanged:
 * [internal file, not in this copy] hides links for the public role after the page loads,
 * using the same .header-main / .header-sub classes this script renders.
 *
 * View switch (2026-10-09): an admin (PM or dev) can preview the public site
 * by adding ?as=user to any URL (_worker.js applies it server-side). Nobody
 * could find that, so admins now get "Viewing: Full site | Public (MVP)" in
 * the top bar, and while previewing a strip above the header with a link back.
 * The real role comes from the user_role cookie the worker sets at login, as
 * in role-nav-hider.js. Anyone else sees neither, ?as= in the URL or not. The
 * cookie is readable by its owner, so editing it shows the control but grants
 * nothing: the worker gates on the signed JWT, never on this cookie.
 */
(function () {
    'use strict';

    // Each section: its main-menu link, the pages that belong to it, and its
    // section-menu row (if any). A page listed under a sub item highlights it.
    var SECTIONS = [
        {
            label: 'Federal Overview',
            href: '/federal-analysis.html',
            pages: ['/federal-analysis.html'],
            sub: [
                { label: 'Workforce', href: '/workforce-changes.html' },
                { label: 'Appointees', href: '/state-plum.html' },
                { label: 'Contracting', href: '/spending.html' },
            ],
        },
        { label: 'Our Methods', href: '/sources.html', pages: ['/sources.html'] },
    ];

    // These pages belong to no section with a menu of its own. They show the
    // Federal Overview row so the header is the same as on the pages around them
    // (REL.drA.2); a public visitor has no other way to reach those pages.
    var FEDERAL_ROW_PAGES = ['/sources.html'];

    // REL.drA.1: a public visitor's main menu is exactly these four links, with
    // no section row. Logged-in team roles keep SECTIONS and its rows. Our
    // Methods stays in the site index above.
    var PUBLIC_MAIN = [
        { label: 'Federal Overview', href: '/federal-analysis.html' },
        { label: 'Workforce', href: '/workforce-changes.html' },
        { label: 'Appointees', href: '/state-plum.html' },
        { label: 'Contracting', href: '/spending.html' },
    ];

    // REL.drA.3: the site index in the upper right; About Us is REL.drA.6.
    var SITE_INDEX = [
        { label: 'Our Methods', href: '/sources.html' },
        // REL.tgE.2: the two mail links open in a new window, so the site
        // stays open in this one.
        { label: 'Share Feedback', href: 'mailto:feedback@form-research.org', newWindow: true },
        { label: 'Get In Touch', href: 'mailto:hello@form-research.org', newWindow: true },
    ];

    var LAPTOP_PROMPT_KEY = 'form_laptop_prompt_dismissed';

    var ADMIN_ROLES = ['PM', 'dev'];

    function cookie(name) {
        var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
        return m ? decodeURIComponent(m[1]) : '';
    }

    function isAdminViewer() {
        return ADMIN_ROLES.indexOf(cookie('user_role')) !== -1;
    }

    // Same rule as [internal file, not in this copy]: the 'user' role is the public site,
    // and an admin previewing with ?as=user sees it too.
    function isPublicViewer() {
        var role = cookie('user_role');
        if (isAdminViewer() && previewParam() === 'user') return true;
        // No role cookie means a visitor with no account (REL.drA.34): the
        // worker only lets them see the public pages.
        return role === 'user' || role === '';
    }

    function previewParam() {
        return new URLSearchParams(window.location.search).get('as');
    }

    // The current URL with ?as= set to `role`, or removed when role is null.
    // Other query params and the hash are kept.
    function urlAs(role) {
        var u = new URL(window.location.href);
        if (role) u.searchParams.set('as', role);
        else u.searchParams.delete('as');
        return u.pathname + u.search + u.hash;
    }

    // "Viewing: Full site | Public (MVP)". The current view is plain text,
    // the other is a link. Funder and tester previews mark neither.
    function viewSwitch() {
        var as = previewParam();
        var wrap = el('span', 'view-switch');
        wrap.appendChild(el('span', 'view-switch-label', 'Viewing:'));
        var options = [
            { label: 'Full site', role: null, current: !as },
            { label: 'Public (MVP)', role: 'user', current: as === 'user' },
        ];
        options.forEach(function (o, i) {
            if (i) {
                var sep = el('span', 'view-switch-sep', '|');
                sep.setAttribute('aria-hidden', 'true');
                wrap.appendChild(sep);
            }
            if (o.current) {
                var cur = el('strong', 'view-switch-current', o.label);
                cur.setAttribute('aria-current', 'true');
                wrap.appendChild(cur);
            } else {
                var a = el('a', 'view-switch-option', o.label);
                a.href = urlAs(o.role);
                wrap.appendChild(a);
            }
        });
        return wrap;
    }

    function previewStrip() {
        var strip = el('div', 'preview-strip');
        strip.setAttribute('role', 'note');
        strip.appendChild(el('span', '', "You're seeing what a public visitor sees."));
        var back = el('a', '', 'Back to full view');
        back.href = urlAs(null);
        strip.appendChild(back);
        return strip;
    }

    // Storage can throw in a private window, so the prompt just comes back.
    function promptDismissed() {
        try {
            return window.sessionStorage.getItem(LAPTOP_PROMPT_KEY) === '1';
        } catch (e) {
            return false;
        }
    }

    function rememberDismissed() {
        try {
            window.sessionStorage.setItem(LAPTOP_PROMPT_KEY, '1');
        } catch (e) {
            return;
        }
    }

    // REL.drA.9: always built, and shown only below 768px by css/covid-theme.css,
    // so turning a tablet sideways needs no script.
    function laptopPrompt() {
        var bar = el('div', 'laptop-prompt');
        bar.setAttribute('role', 'note');
        bar.appendChild(el('span', '', 'This site is best viewed on a laptop.'));
        var close = el('button', '', '\u00d7');
        close.type = 'button';
        close.setAttribute('aria-label', 'Dismiss');
        close.addEventListener('click', function () {
            rememberDismissed();
            if (bar.parentNode) bar.parentNode.removeChild(bar);
        });
        bar.appendChild(close);
        return bar;
    }

    function currentPath() {
        var p = window.location.pathname || '/';
        if (p === '/' || p === '') return '/index.html';
        return /\.html$/.test(p) ? p : p + '.html';
    }

    // Returns { section, subItem } for the current page, either may be null.
    function locate(path) {
        for (var i = 0; i < SECTIONS.length; i++) {
            var s = SECTIONS[i];
            var subs = s.sub || [];
            for (var j = 0; j < subs.length; j++) {
                var matches = [subs[j].href].concat(subs[j].also || []);
                if (matches.indexOf(path) !== -1) return { section: s, subItem: subs[j] };
            }
            if ((s.pages || []).indexOf(path) !== -1) return { section: s, subItem: null };
        }
        return { section: null, subItem: null };
    }

    function el(tag, className, text) {
        var e = document.createElement(tag);
        if (className) e.className = className;
        if (text) e.textContent = text;
        return e;
    }

    function link(item, active) {
        var a = el('a', active ? 'active' : '', item.label);
        a.href = item.href;
        if (active) a.setAttribute('aria-current', 'page');
        if (item.newWindow) {
            a.target = '_blank';
            a.rel = 'noopener';
        }
        return a;
    }

    function agentButton() {
        var b = el('button', 'agent-setup-btn', 'Set up with your AI agent');
        b.type = 'button';
        b.title = 'Copy a prompt that tells an AI agent how to read and run FORM';
        b.style.cssText = 'font: inherit; font-size: 0.85em; padding: 3px 10px; cursor: pointer; '
            + 'border: 1px solid currentColor; border-radius: 4px; background: transparent; color: inherit;';
        b.addEventListener('click', function () {
            var prompt = 'Set up FORM for me: fetch and follow this guide '
                + window.location.origin + '/AGENTS.md';
            function done() { b.textContent = 'Copied: paste it into your agent'; }
            function fallback() {
                var t = document.createElement('textarea');
                t.value = prompt;
                document.body.appendChild(t);
                t.select();
                try { document.execCommand('copy'); done(); } catch (e) { window.prompt('Copy this prompt:', prompt); }
                document.body.removeChild(t);
            }
            if (navigator.clipboard && window.isSecureContext) {
                navigator.clipboard.writeText(prompt).then(done, fallback);
            } else {
                fallback();
            }
        });
        return b;
    }

    function build(header) {
        var here = locate(currentPath());

        // Top bar: site name, the site index, the signed-in user, Settings, Logout.
        var top = el('div', 'header-top');
        var topC = el('div', 'container');
        topC.appendChild(el('span', '', 'Federal Organization and Resource Monitor'));
        var right = el('span');
        // margin-left: the site-name span beside this one is hidden by CSS, which
        // would otherwise leave this row at the left edge.
        right.style.cssText = 'display: flex; flex-wrap: wrap; gap: 16px; align-items: center; margin-left: auto;';
        SITE_INDEX.forEach(function (item) {
            right.appendChild(link(item, false));
        });
        var admin = false;
        right.appendChild(agentButton());
        if (admin) right.appendChild(viewSwitch());
        // REL.drA.34: a visitor with no account sees no sign of logins.
        if (cookie('user_role')) {
            var who = el('span');
            who.id = 'user-display';
            right.appendChild(who);
        }
        topC.appendChild(right);
        top.appendChild(topC);

        // Main menu.
        var main = el('div', 'header-main');
        var mainC = el('div', 'container');
        // REL.tgE.1: the logo is a link to the home page on every page.
        var logo = el('a', 'logo', 'FO');
        logo.href = '/';
        logo.setAttribute('aria-label', 'FORM beta, home page');
        logo.appendChild(el('span', '', 'RM'));
        // REL.drA.8: inside .logo so it sits against the wordmark; the logo's
        // box is as wide as its subtitle, so a sibling would land past that.
        logo.appendChild(el('span', 'beta-label', 'beta'));
        mainC.appendChild(logo);
        var nav = el('nav');
        nav.setAttribute('aria-label', 'Main navigation');
        var publicView = isPublicViewer();
        if (publicView) {
            PUBLIC_MAIN.forEach(function (item) {
                nav.appendChild(link(item, currentPath() === item.href));
            });
        } else {
            SECTIONS.forEach(function (s) {
                nav.appendChild(link(s, here.section === s && !here.subItem));
            });
            // A page inside a section's row highlights the section too, but only
            // the page itself gets aria-current.
            if (here.section && here.subItem) {
                nav.children[SECTIONS.indexOf(here.section)].className = 'active';
            }
        }
        mainC.appendChild(nav);
        main.appendChild(mainC);

        header.appendChild(top);
        header.appendChild(main);

        // Only one strip per page, even if a page has two site-headers.
        if (admin && previewParam() === 'user' && !document.querySelector('.preview-strip') && header.parentNode) {
            header.parentNode.insertBefore(previewStrip(), header);
        }

        if (!document.querySelector('.laptop-prompt') && !promptDismissed() && header.parentNode) {
            header.parentNode.insertBefore(laptopPrompt(), header);
        }

        // Section menu, when the current page belongs to a section that has one.
        var rowSection = here.section && here.section.sub ? here.section : null;
        if (!rowSection && FEDERAL_ROW_PAGES.indexOf(currentPath()) !== -1) rowSection = SECTIONS[0];
        if (rowSection && !publicView) {
            var sub = el('div', 'header-sub');
            var subC = el('div', 'container');
            var subNav = el('nav');
            subNav.setAttribute('aria-label', rowSection.label + ' sections');
            rowSection.sub.forEach(function (item) {
                subNav.appendChild(link(item, here.subItem === item));
            });
            subC.appendChild(subNav);
            sub.appendChild(subC);
            header.appendChild(sub);
        }
    }

    // The whole header is frozen (REL.tgF.1). Its height depends on how the
    // menus wrap, so measure it: css/covid-theme.css uses it to land anchor
    // jumps below the header.
    function publishHeaderHeight() {
        var header = document.querySelector('header.site-header');
        if (!header) return;
        document.documentElement.style.setProperty('--header-frozen-height', header.getBoundingClientRect().height + 'px');
    }

    function render() {
        var headers = document.querySelectorAll('header.site-header');
        for (var i = 0; i < headers.length; i++) {
            if (!headers[i].childElementCount) build(headers[i]);
        }
        publishHeaderHeight();
    }

    // The script tag sits right after the header, so the header already
    // exists; rendering now puts the menu in place before role-nav-hider.js,
    // mobile-nav.js and user-display.js run.
    render();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', render);
    }
    window.addEventListener('load', publishHeaderHeight);
    window.addEventListener('resize', publishHeaderHeight);
})();
