// WALK.20 mobile nav: on narrow screens the three-row header (main nav +
// sub nav) wraps into a ~700px stack that eats the whole phone screen. This
// script injects a hamburger toggle into the .header-main row and lets the
// user collapse/expand the nav. Desktop is untouched: the button is display:none
// above the breakpoint (see the mobile block in css/bulletin-system.css) and the
// nav shows normally.
//
// No framework, no inline handlers (CSP forbids inline onclick on these pages;
// see feedback_csp_inline_handlers_silently_break). Self-contained: the button
// is built here rather than added to 27 HTML files.
(function () {
  'use strict';

  var BREAKPOINT = 768; // must match the @media (max-width:768px) rule

  function init() {
    var header = document.querySelector('.covid-theme header') || document.querySelector('header');
    if (!header) return;
    var mainContainer = header.querySelector('.header-main .container');
    if (!mainContainer) return;
    // Avoid double-injection if the script somehow runs twice.
    if (header.querySelector('.mobile-nav-toggle')) return;

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mobile-nav-toggle';
    btn.setAttribute('aria-label', 'Toggle navigation menu');
    btn.setAttribute('aria-expanded', 'false');
    // Hamburger glyph (three bars). aria-hidden so the label above is what AT reads.
    btn.innerHTML = '<span aria-hidden="true">☰</span>';

    // The nav rows we collapse: the main nav and the sub nav (if present).
    var mainNav = header.querySelector('.header-main nav');
    var subNav = header.querySelector('.header-sub nav');
    var subBar = header.querySelector('.header-sub');

    function setOpen(open) {
      header.classList.toggle('mobile-nav-open', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    btn.addEventListener('click', function () {
      var open = !header.classList.contains('mobile-nav-open');
      setOpen(open);
    });

    // Collapse the menu again after the user taps a destination (so the next
    // page does not start with a stuck-open menu look) and on resize back to
    // desktop width.
    [mainNav, subNav].forEach(function (nav) {
      if (!nav) return;
      nav.addEventListener('click', function (e) {
        if (e.target.tagName === 'A' && window.innerWidth <= BREAKPOINT) {
          setOpen(false);
        }
      });
    });

    window.addEventListener('resize', function () {
      if (window.innerWidth > BREAKPOINT) setOpen(false);
    });

    // Between the logo and the nav: the logo row puts it at the right edge, and
    // the keyboard reaches it just before the links it opens.
    mainContainer.insertBefore(btn, mainNav && mainNav.parentNode === mainContainer ? mainNav : null);

    // Mark the sub-bar so the CSS can fold it into the same collapsed group.
    if (subBar) subBar.classList.add('has-mobile-toggle');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
