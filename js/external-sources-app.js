/**
 * External Sources Page App
 *
 * Renders evaluated external transparency data sources (StratML, OMB FPI, etc.)
 * using the Phase 2 provenance system: tier badges, temporal health indicators,
 * and "Cite This Data" buttons backed by the citation manager.
 *
 * Reads data/external_sources.json and produces one card per source with
 * complete provenance metadata exposed to the user.
 */
(function () {
  'use strict';

  const TIER_LABELS = {
    A: 'Tier A — Official Government',
    B: 'Tier B — Standards-Based / Oversight',
    C: 'Tier C — FORM Derived',
    D: 'Tier D — External / Unverified'
  };

  const DECISION_LABELS = {
    approved_for_integration: { text: 'Approved for integration', cls: 'decision-approved' },
    rejected_for_integration: { text: 'Rejected', cls: 'decision-rejected' },
    pending_review: { text: 'Pending review', cls: 'decision-pending' }
  };

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else node.setAttribute(k, attrs[k]);
      });
    }
    if (children) {
      children.forEach(function (c) {
        if (c) node.appendChild(c);
      });
    }
    return node;
  }

  function renderScope(scope) {
    if (!scope) return null;
    const dl = el('dl', { class: 'source-scope' });
    Object.keys(scope).forEach(function (key) {
      const val = scope[key];
      const label = key.replace(/_/g, ' ');
      dl.appendChild(el('dt', { text: label }));
      if (Array.isArray(val)) {
        const ul = el('ul');
        val.forEach(function (item) {
          ul.appendChild(el('li', { text: item }));
        });
        const dd = el('dd');
        dd.appendChild(ul);
        dl.appendChild(dd);
      } else if (typeof val === 'object' && val !== null) {
        dl.appendChild(el('dd', { text: JSON.stringify(val) }));
      } else {
        dl.appendChild(el('dd', { text: String(val) }));
      }
    });
    return dl;
  }

  function renderUseCases(cases) {
    if (!cases || !cases.length) return null;
    const wrap = el('div', { class: 'source-use-cases' });
    wrap.appendChild(el('h4', { text: 'Integration use cases' }));
    const ul = el('ul');
    cases.forEach(function (c) {
      ul.appendChild(el('li', { text: c }));
    });
    wrap.appendChild(ul);
    return wrap;
  }

  function renderLimitations(lims) {
    if (!lims || !lims.length) return null;
    const wrap = el('div', { class: 'source-limitations' });
    wrap.appendChild(el('h4', { text: 'Limitations' }));
    const ul = el('ul');
    lims.forEach(function (l) {
      ul.appendChild(el('li', { text: l }));
    });
    wrap.appendChild(ul);
    return wrap;
  }

  function renderSourceCard(source) {
    const card = el('div', { class: 'source-card tier-' + source.tier.toLowerCase() });

    // Header: name + tier badge container
    const header = el('div', { class: 'source-header' });
    const titleBlock = el('div', { class: 'source-title-block' });
    titleBlock.appendChild(el('h3', { class: 'source-name', text: source.name }));
    if (source.full_name && source.full_name !== source.name) {
      titleBlock.appendChild(el('p', { class: 'source-fullname', text: source.full_name }));
    }
    if (source.url) {
      const link = el('a', {
        class: 'source-url',
        href: source.url,
        target: '_blank',
        rel: 'noopener noreferrer'
      });
      link.textContent = source.url;
      titleBlock.appendChild(link);
    }
    header.appendChild(titleBlock);

    // Provenance badge container - populated below using ProvenanceBadge
    const badgeContainer = el('div', { class: 'source-badge-container' });
    header.appendChild(badgeContainer);

    card.appendChild(header);

    // Tier rationale
    if (source.tier_rationale) {
      const rationale = el('div', { class: 'source-rationale tier-' + String(source.tier).toLowerCase() });
      rationale.appendChild(el('strong', { text: TIER_LABELS[source.tier] || 'Tier ' + source.tier }));
      rationale.appendChild(el('p', { text: source.tier_rationale }));
      card.appendChild(rationale);
    }

    // Decision pill (skipped when the source has no decision, which used to
    // render an empty grey pill)
    if (source.decision) {
      const decisionInfo = DECISION_LABELS[source.decision] || { text: source.decision, cls: 'decision-default' };
      const decisionPill = el('div', { class: 'source-decision ' + decisionInfo.cls });
      decisionPill.textContent = decisionInfo.text;
      card.appendChild(decisionPill);
    }

    // Decision rationale
    if (source.decision_rationale) {
      card.appendChild(el('p', { class: 'source-decision-rationale', text: source.decision_rationale }));
    }

    // Data type
    if (source.data_type) {
      const dt = el('p', { class: 'source-data-type' });
      dt.appendChild(el('strong', { text: 'Data type: ' }));
      dt.appendChild(document.createTextNode(source.data_type));
      card.appendChild(dt);
    }

    // Scope
    const scope = renderScope(source.scope);
    if (scope) card.appendChild(scope);

    // Standards
    if (source.standards && source.standards.length) {
      const stds = el('div', { class: 'source-standards' });
      stds.appendChild(el('h4', { text: 'Standards' }));
      const ul = el('ul');
      source.standards.forEach(function (s) {
        ul.appendChild(el('li', { text: s }));
      });
      stds.appendChild(ul);
      card.appendChild(stds);
    }

    // Data access
    if (source.data_access) {
      const da = el('div', { class: 'source-data-access' });
      da.appendChild(el('h4', { text: 'Data access' }));
      const dl = el('dl');
      Object.keys(source.data_access).forEach(function (k) {
        dl.appendChild(el('dt', { text: k.replace(/_/g, ' ') }));
        dl.appendChild(el('dd', { text: String(source.data_access[k]) }));
      });
      da.appendChild(dl);
      card.appendChild(da);
    }

    // Use cases / limitations
    const useCases = renderUseCases(source.integration_use_cases);
    if (useCases) card.appendChild(useCases);
    const lims = renderLimitations(source.limitations);
    if (lims) card.appendChild(lims);

    // Action row: Cite + (optionally) verify on source
    const actions = el('div', { class: 'source-actions' });
    const citeBtn = el('button', {
      class: 'source-cite-btn',
      type: 'button',
      'data-source-id': source.id
    });
    citeBtn.textContent = 'Cite this source';
    actions.appendChild(citeBtn);
    card.appendChild(actions);

    // After the card is in the DOM, attach a provenance badge so it picks up
    // tier styling consistently with the rest of the platform.
    // ProvenanceBadge constructor signature: (container, config).
    // We do NOT wrap this in try/catch — if the constructor fails, the
    // failure should surface in the console rather than be hidden by a
    // silent static fallback (see nofake-audit-phase2-round2.md F4).
    setTimeout(function () {
      if (typeof ProvenanceBadge === 'undefined') return;
      new ProvenanceBadge(badgeContainer, {
        source: source.name,
        sourceUrl: source.url || null,
        sourceTier: source.tier,
        temporalHealth: source.temporal_health || null,
        collectedAt: source.evaluated_at || null,
        notes: source.tier_rationale || null,
        methodology: source.tier === 'A' && source.id === 'omb_fpi_official'
          ? '/sources.html'
          : source.tier === 'B' && source.id === 'stratml'
          ? '/sources.html'
          : null
      });
    }, 0);

    // Wire the cite button to the citation manager
    citeBtn.addEventListener('click', function () {
      if (typeof TSCCitations === 'undefined') {
        alert('Citation manager not loaded.');
        return;
      }
      TSCCitations.createCitationModal({
        source: source.name,
        title: source.full_name || source.name,
        collectedAt: source.evaluated_at || new Date().toISOString(),
        agency: 'External',
        sourceTier: source.tier,
        url: source.url || null
      }, card);
    });

    return card;
  }

  function renderTierLegend(tierDefs) {
    if (!tierDefs) return null;
    const wrap = el('section', { class: 'tier-legend' });
    wrap.appendChild(el('h2', { text: 'Dataset types' }));
    const dl = el('dl');
    // Tiers B, C and D stay in the data and on the elevated views; this box
    // names only Tier A, the one every public source carries (REL.drA.28,
    // REL.tgE.6).
    ['A'].forEach(function (tier) {
      if (!tierDefs[tier]) return;
      const dt = el('dt', { class: 'tier-pill tier-' + tier.toLowerCase() });
      dt.textContent = 'Tier ' + tier;
      dl.appendChild(dt);
      dl.appendChild(el('dd', { text: tierDefs[tier] }));
    });
    wrap.appendChild(dl);
    const cite = el('p', { class: 'tier-legend-cite' });
    cite.appendChild(document.createTextNode('Click '));
    cite.appendChild(el('em', { text: 'Cite this source' }));
    cite.appendChild(document.createTextNode(" on any card to generate APA, Chicago, MLA, BibTeX, or RIS citations that reference each source's original URL."));
    wrap.appendChild(cite);
    return wrap;
  }

  function renderError(container, msg) {
    container.innerHTML = '';
    container.appendChild(el('div', { class: 'sources-error', text: msg }));
  }

  async function init() {
    const listEl = document.getElementById('sources-list');
    const legendEl = document.getElementById('sources-legend');
    const updatedEl = document.getElementById('sources-updated');

    if (!listEl) return;

    let registry;
    try {
      const res = await fetch('data/external_sources.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      registry = await res.json();
    } catch (e) {
      renderError(listEl, 'Could not load external_sources.json: ' + e.message);
      return;
    }

    // The date comes from the build stamp, the commit the deploy was built
    // from, so nobody hand-types it (REL.drA.28). No stamp means no date line.
    if (updatedEl) {
      fetch('data/version.json', { cache: 'no-cache' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (v) {
          const day = v && v.commit_date ? String(v.commit_date).slice(0, 10) : '';
          if (day) updatedEl.textContent = 'Last updated: ' + day;
        })
        .catch(function () {});
    }

    if (legendEl && registry.tier_definitions) {
      const legend = renderTierLegend(registry.tier_definitions);
      if (legend) legendEl.appendChild(legend);
    }

    const sources = registry.sources || {};

    // REL.12 (PI (WashU) 2026-07-22): the public (MVP) view should list only the
    // sources that back pages the public user can actually reach, not the full
    // internal transparency-partner evaluation. Sources carry an mvp:true flag
    // (OPM FedScope, OPM Workforce Changes, USASpending, OPM PLUM); everything else backs Tier-3
    // pages the public role cannot open. Elevated roles see every source. This
    // mirrors the role gate in role-nav-hider.js / api/_helpers.js.
    function getCookie(name) {
      const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
      return m ? decodeURIComponent(m[1]) : '';
    }
    const cookieRole = getCookie('user_role');
    const previewParam = new URLSearchParams(window.location.search).get('as');
    const effectiveRole =
      (['PM', 'dev'].includes(cookieRole) && ['user', 'viewer', 'tester'].includes(previewParam))
        ? previewParam
        : cookieRole;
    // REL.tgI.1: no role cookie is a visitor with no account (REL.drA.34),
    // who is public too; role-nav-hider.js already treats it so.
    const isPublic = (effectiveRole === 'user' || effectiveRole === '');

    // Order: tier A first, then B, C, D, with rejected at the end.
    const order = { A: 0, B: 1, C: 2, D: 3 };
    const sourceArr = Object.keys(sources)
      .map(function (k) { return sources[k]; })
      .filter(function (s) { return isPublic ? s.mvp === true : true; });
    sourceArr.sort(function (a, b) {
      if (a.decision === 'rejected_for_integration' && b.decision !== 'rejected_for_integration') return 1;
      if (b.decision === 'rejected_for_integration' && a.decision !== 'rejected_for_integration') return -1;
      const at = order[a.tier] != null ? order[a.tier] : 99;
      const bt = order[b.tier] != null ? order[b.tier] : 99;
      return at - bt;
    });

    // PM.20: union records the site links to but draws no figure from carry
    // related_record:true and render in their own section, so the main list
    // stays "where the data on this site comes from".
    const relatedSection = document.getElementById('related-records');
    const relatedList = document.getElementById('related-records-list');
    sourceArr.forEach(function (s) {
      if (s.related_record && relatedList) {
        relatedList.appendChild(renderSourceCard(s));
        relatedSection.hidden = false;
      } else {
        listEl.appendChild(renderSourceCard(s));
      }
    });

    // Scope-conflict panel: exercise conflict-detection on real overlapping
    // values. Rendered only if scope_conflicts is present in the registry
    // and the conflict-detection module is loaded.
    const conflictsEl = document.getElementById('scope-conflicts');
    // REL.12: the scope-conflict panel compares internal transparency partners
    // (OMB FPI vs an outside alternative inventory, etc.), none of which are MVP sources, so hide it from
    // the public view along with the non-MVP source cards.
    if (!isPublic && conflictsEl && Array.isArray(registry.scope_conflicts) && registry.scope_conflicts.length) {
      try {
        await renderScopeConflicts(conflictsEl, registry.scope_conflicts);
      } catch (e) {
        renderError(conflictsEl, 'Could not render scope conflicts: ' + e.message);
      }
    }
  }

  // Cache for fetched data files used by scope conflicts.
  const fileCache = {};

  async function loadJsonOnce(path) {
    if (fileCache[path]) return fileCache[path];
    const res = await fetch(path, { cache: 'no-cache' });
    if (!res.ok) throw new Error(path + ' HTTP ' + res.status);
    fileCache[path] = await res.json();
    return fileCache[path];
  }

  // Registered resolvers for value_from_file references in the registry.
  // Each resolver is a pure async function of a JSON document + spec args
  // returning a number. Adding a new pointer means adding a resolver here
  // and referencing it by name in the JSON, NOT changing parsing rules.
  const RESOLVERS = {
    // Sum agencies.*.fiscal_years.<fy>.budgetary_resources from
    // [internal data file, not in this copy]. spec.fiscal_year is required.
    budget_execution_sum: function (doc, spec) {
      if (!spec.fiscal_year) {
        throw new Error('budget_execution_sum requires fiscal_year');
      }
      let total = 0;
      Object.values(doc.agencies || {}).forEach(function (a) {
        const fyRec = a.fiscal_years && a.fiscal_years[spec.fiscal_year];
        if (fyRec && typeof fyRec.budgetary_resources === 'number') {
          total += fyRec.budgetary_resources;
        }
      });
      return total;
    },
    // Sum agencies.*.cbj.value from [internal data file, not in this copy].
    cbj_conflicts_cbj_sum: function (doc) {
      let total = 0;
      Object.values(doc.agencies || {}).forEach(function (rec) {
        if (rec.cbj && typeof rec.cbj.value === 'number') total += rec.cbj.value;
      });
      return total;
    }
  };

  async function resolveValueFromFile(spec) {
    if (!spec || typeof spec !== 'object') {
      throw new Error('resolveValueFromFile: spec must be an object with path/resolver');
    }
    const fn = RESOLVERS[spec.resolver];
    if (!fn) {
      throw new Error('Unknown resolver: ' + spec.resolver);
    }
    const doc = await loadJsonOnce(spec.path);
    return fn(doc, spec);
  }

  // Default ~3 significant digits, unit chosen so the value sits in [1, 1000).
  // When approximate=true, render with one significant figure and a leading
  // ~ so the displayed precision matches the upstream certainty (e.g. for
  // round-number claims like FPI's "$7T coverage").
  function formatUsd(usd, approximate) {
    if (usd == null) return '—';
    const abs = Math.abs(usd);
    let unit, divisor;
    if (abs >= 1e12) { unit = 'T'; divisor = 1e12; }
    else if (abs >= 1e9) { unit = 'B'; divisor = 1e9; }
    else if (abs >= 1e6) { unit = 'M'; divisor = 1e6; }
    else { return '$' + Math.round(usd).toLocaleString(); }
    const v = usd / divisor;
    if (approximate) {
      // 1 sig fig plus a tilde marker. Use toPrecision(1) rather than
      // Math.round — round-to-integer leaves 35.08 as 35 (2 sig figs)
      // and 696.62 as 697 (3 sig figs); toPrecision(1) gives 4e+1 → 40
      // and 7e+2 → 700 respectively, which is the actual one-sig-fig
      // contract the function advertises.
      const oneSigFig = Number(v.toPrecision(1));
      return '~$' + oneSigFig + unit;
    }
    const av = Math.abs(v);
    let digits;
    if (av >= 100) digits = 1;       // 696.6
    else if (av >= 10) digits = 2;   // 12.24
    else digits = 3;                 // 2.213
    return '$' + v.toFixed(digits) + unit;
  }

  function formatCount(n, approximate) {
    if (approximate) {
      // Mirror formatUsd's approximate path: 1 sig fig + leading tilde,
      // so a count marked approximate doesn't render at full precision
      // and imply more certainty than the upstream source committed to.
      const oneSigFig = Number(n.toPrecision(1));
      return '~' + oneSigFig.toLocaleString();
    }
    return n.toLocaleString();
  }

  function formatValue(value, unit, approximate) {
    if (value == null) return '—';
    return unit === 'count' ? formatCount(value, approximate) : formatUsd(value, approximate);
  }

  async function renderScopeConflicts(container, conflicts) {
    container.innerHTML = '';
    container.appendChild(el('h2', { text: 'Cross-source scope checks' }));
    container.appendChild(el('p', {
      class: 'scope-conflicts-intro',
      text: 'When two authoritative sources publish numbers that look like the same thing but are not, we surface the difference here. The conflict-detection module computes the variance and a severity bucket; we annotate why the numbers differ.'
    }));

    for (const conf of conflicts) {
      try {
        await renderOneScopeConflict(container, conf);
      } catch (err) {
        // Per-conflict isolation: a malformed entry shouldn't break the
        // whole panel. Render an inline error card for this entry only
        // and keep going so the other cards still render.
        console.error('scope_conflict render failed for', conf && conf.id, err);
        const errCard = el('div', { class: 'source-card scope-conflict-card' });
        errCard.style.borderLeftColor = '#991b1b';
        errCard.appendChild(el('h3', {
          class: 'source-name',
          text: (conf && conf.metric) || 'Unnamed scope check'
        }));
        errCard.appendChild(el('p', {
          class: 'source-decision-rationale',
          text: 'Could not render this scope check: ' + err.message
        }));
        container.appendChild(errCard);
      }
    }
  }

  // Render one scope-conflict card. Throws on resolver / data errors so
  // renderScopeConflicts can catch per-iteration. Pulled out to keep the
  // surrounding loop a clean try-each shape (see F22 in
  // [internal note, not in this copy]).
  async function renderOneScopeConflict(container, conf) {
      const card = el('div', { class: 'source-card scope-conflict-card' });
      card.appendChild(el('h3', { class: 'source-name', text: conf.metric }));

      const unit = conf.unit || 'usd';

      // Resolve any value_from_file references via the named resolver
      // registry. Unknown resolvers throw (caught by the outer try/catch in
      // init); inline value_usd / value_count are used directly.
      const sources = [];
      for (const s of conf.sources) {
        let value = null;
        if (typeof s.value_usd === 'number') {
          value = s.value_usd;
        } else if (typeof s.value_count === 'number') {
          value = s.value_count;
        } else if (s.value_from_file) {
          value = await resolveValueFromFile(s.value_from_file);
        }
        sources.push({
          label: s.label,
          tier: s.tier,
          value: value,
          approximate: !!s.approximate,
          source_url: s.source_url
        });
      }

      // Compute severity. For USD comparisons, use the real conflict
      // detector (which has $1M significance floor + 10% relative threshold).
      // For count comparisons, compute relative variance directly since the
      // detector's significance floor is dollar-denominated.
      let severity = 'low';
      if (sources.length === 2 && sources[0].value != null && sources[1].value != null) {
        if (unit === 'count') {
          const denom = Math.max(sources[0].value, sources[1].value);
          const pct = denom > 0 ? Math.abs(sources[0].value - sources[1].value) / denom : 0;
          if (pct > 0.5) severity = 'critical';
          else if (pct > 0.25) severity = 'high';
          else if (pct > 0.1) severity = 'medium';
          else severity = 'low';
        } else if (typeof window.TSCConflicts !== 'undefined') {
          const c = window.TSCConflicts.compareValues(
            { source: sources[0].label, value: sources[0].value, tier: sources[0].tier },
            { source: sources[1].label, value: sources[1].value, tier: sources[1].tier }
          );
          if (c) severity = c.severity;
        }
      }

      const sevColor = ({ critical: '#991b1b', high: '#b45309', medium: '#a16207', low: '#15803d' })[severity] || '#6b7280';
      card.style.borderLeftColor = sevColor;

      const sevPill = el('span', { class: 'source-decision' });
      sevPill.style.background = sevColor + '22';
      sevPill.style.color = sevColor;
      sevPill.textContent = severity + ' variance';
      card.appendChild(sevPill);

      // Two-row table
      const table = document.createElement('table');
      table.style.width = '100%';
      table.style.borderCollapse = 'collapse';
      table.style.fontSize = '14px';
      table.style.marginTop = '12px';
      const thead = document.createElement('thead');
      thead.innerHTML = '<tr style="border-bottom: 1px solid #e5e7eb;"><th style="text-align:left; padding:6px 8px;">Source</th><th style="text-align:left; padding:6px 8px;">Tier</th><th style="text-align:right; padding:6px 8px;">Value</th></tr>';
      table.appendChild(thead);
      const tbody = document.createElement('tbody');
      sources.forEach(function (s) {
        const tr = document.createElement('tr');
        const valText = formatValue(s.value, unit, s.approximate);
        const linkHtml = s.source_url ? ' &middot; <a href="' + s.source_url + '" target="_blank" rel="noopener noreferrer">link</a>' : '';
        tr.innerHTML = '<td style="padding:8px;"><strong>' + s.label + '</strong>' + linkHtml + '</td>' +
                       '<td style="padding:8px;">Tier ' + s.tier + '</td>' +
                       '<td style="padding:8px; text-align:right; font-variant-numeric: tabular-nums;">' + valText + '</td>';
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      card.appendChild(table);

      const expl = el('p', { class: 'source-decision-rationale' });
      expl.style.marginTop = '12px';
      expl.innerHTML = '<strong>Why these differ:</strong> ' + conf.explanation +
        ' <a href="/sources.html#conflict-resolution" style="color: #2563eb;">How conflict detection works</a>.';
      card.appendChild(expl);

      container.appendChild(card);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
