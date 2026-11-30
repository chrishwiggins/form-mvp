# Design System

The site uses a data-journalism aesthetic: paper-warm backgrounds, ink-black type, accent red, single source of truth in `css/bulletin-system.css`.

## Tokens (CSS variables)

Defined in `css/bulletin-system.css` lines ~15-30:

| Token | Hex | Use |
|---|---|---|
| `--paper` | `#fbf9f4` | Page background |
| `--paper-warm` | `#f3ede0` | Pull-out blocks (sources, callouts) |
| `--paper-edge` | `#ece8de` | Borders, dividers |
| `--paper-white` | `#ffffff` | Card surfaces |
| `--ink` | `#1a1a1a` | Body type |
| `--ink-soft` | `#555555` | Captions, muted body |
| `--ink-mute` | `#8a8580` | Source notes, very soft type |
| `--navy` | `#1a2a3a` | Headlines, masthead |
| `--accent` | `#b91c1c` | Accent red (rule lines, key callouts) |
| `--accent-soft` | `#d63838` | Hover state for accent |
| `--mark` | `#d4a017` | Highlighter yellow (rare; key data only) |

Use the variables, not the literal hex values. If you need a new color, add it to the variables block first.

## Components

### Source attribution

Every page that displays data should attribute the source. Two components, both already rolled out across 7 pages:

**`.bulletin-source-block`** - the standalone end-of-page source block. Pull-out paper-warm background with a 3px accent-red left border and "SOURCE" kicker. Use for the canonical source attribution at the bottom of a page.

```html
<aside class="bulletin-source-block">
  All data from <a href="https://www.usaspending.gov/" target="_blank" rel="noopener">USASpending.gov</a>.
  FY2024-2025 obligations, agency-level budgetary resources endpoint.
</aside>
```

**`.bulletin-source-note`** - the inline source caption. 12px ink-mute mono text with dotted-underline links. Use under a single chart or table when each viz has its own source.

```html
<p class="bulletin-source-note">
  Source: <a href="https://www.opm.gov/" target="_blank" rel="noopener">OPM FedScope</a> (Sep 2024).
</p>
```

Examples live in `spending.html`, `federal-analysis.html`, `workforce-changes.html`, `state-plum.html`.

### Pill affordance for clickable text

**Rule**: every clickable text element gets a pill (rounded-button) treatment so users can tell hypertext apart from display text. This rule is enforced in `bulletin-system.css` for masthead nav, sub-nav, utility-bar, footer links, view-tabs, view-mode toggles, and `button[class*="-toggle"]`.

When adding a new clickable element, give it one of these existing classes or write a new rule using `border-radius: 999px`. Do not ship a clickable `<a>` or `<button>` without pill styling.

## CSP constraint: no inline event handlers

The Content Security Policy disallows inline `onclick=`, `onsubmit=`, etc. (CSP without `'unsafe-inline'` for scripts). Two pages get a nonce injection on inline `<script>` blocks (`/auth/login`, `/auth/reset`); every other page must use addEventListener.

The pattern: data-attribute markup + delegated listener.

```html
<button data-action="open-modal" data-modal-id="contractor-detail">Show details</button>
```

```javascript
document.addEventListener('click', (e) => {
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (action === 'open-modal') {
    const id = e.target.dataset.modalId;
    openModal(id);
  }
});
```

See `js/contract-display.js` for the canonical example. Inline `onclick` will silently fail on the deployed site (it works locally because wrangler-dev sometimes caches an older CSP), so always test on production after touching event handlers.

## Layering

Two CSS files cover the global scope. Both load on every public page; load order matters.

1. `css/covid-theme.css` - older base layer. Sets layout defaults, typography defaults, page chrome (header, footer, sub-nav). Body class is `covid-theme` (vestigial name from an earlier project; do not rename without an enormous refactor pass).
2. `css/bulletin-system.css` - the current data-journalism overlay. Loads after covid-theme so its tokens, components, and pill rules win the cascade.

Auth pages (`/auth/login`, `/auth/reset`, `/auth/settings`) use a different body class (`bulletin`) and load `bulletin-system.css` only - no `covid-theme.css`. The bulletin-system file has both `body.covid-theme .x` and `body.bulletin .x` selectors to scope correctly.

`css/nsf-theme.css` is a vestigial third file still loaded by ~10 pages. Its rules largely duplicate covid-theme. Do not rely on it for new work; do not delete it without an audit pass on every page header.

`css/styles.css` is the original page-base file (typography, layout grid). Loads before everything.

## What not to do

- Do not introduce a new theme file. We have too many already.
- Do not add Tailwind utility classes to public pages. Only the admin pages and login flow use Tailwind. Public pages use the bulletin tokens directly.
- Do not reach for em-dashes (-) or en-dashes. Use `;`, `:`, `,`, parens, or rewrite. CLAUDE.md disallows them.
- Do not write inline `style="color: ..."` in HTML. The design-system tokens are there for a reason; an inline color will become invisible the next time the theme flips.
- Do not write `cursor: pointer` on a non-clickable element. The pill rule handles affordance for real interactivity.

## Reference

- `css/bulletin-system.css` - tokens, components, layout rules
- `css/covid-theme.css` - base layout/typography
- `css/styles.css` - original page base
- `auth/login.html`, `auth/reset.html`, `auth/settings.html` - bulletin body class examples
- `spending.html` - canonical source-block example
- `js/contract-display.js` - canonical CSP-compliant event handler pattern
