/* glossary.js: jargon hovercard system (WALK.17 + WALK.22)
   Scans page text for known terms, wraps the first occurrence per term per
   section in a marked span, and shows a shared Wikipedia-style preview card on
   hover or focus. Curated blurbs ship in /data/glossary.json; nothing is fetched
   from any external host at runtime. Dependency-free vanilla JS. */
(function () {
  "use strict";

  var GLOSSARY_URL = "/data/glossary.json";
  var HIDE_DELAY_MS = 160;

  // Elements whose text we never rewrite.
  var SKIP_TAGS = {
    SCRIPT: true, STYLE: true, A: true, INPUT: true, TEXTAREA: true,
    BUTTON: true, SELECT: true, OPTION: true, CODE: true, PRE: true,
    LABEL: true, SVG: true, CANVAS: true, NAV: true, HEADER: true,
    FOOTER: true
  };

  var card = null;         // shared hovercard element
  var arrowSpan = null;    // trailing arrow inside the Read-more link
  var titleEl = null;
  var bodyEl = null;
  var moreEl = null;
  var hideTimer = null;
  var activeTerm = null;   // the .gloss-term currently showing the card

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // Nearest sectioning ancestor, so we mark at most once per section.
  function sectionOf(node) {
    var el = node.parentNode;
    while (el && el.nodeType === 1) {
      var tag = el.tagName;
      if (tag === "SECTION" || tag === "ARTICLE" || tag === "MAIN") {
        return el;
      }
      el = el.parentNode;
    }
    return document.body;
  }

  function insideSkipped(node) {
    var el = node.parentNode;
    while (el && el.nodeType === 1) {
      if (SKIP_TAGS[el.tagName]) return true;
      if (el.classList && el.classList.contains("gloss-term")) return true;
      el = el.parentNode;
    }
    return false;
  }

  // Build the shared card once.
  function buildCard() {
    card = document.createElement("div");
    card.className = "gloss-card";
    card.setAttribute("role", "tooltip");
    card.id = "gloss-card-shared";
    card.setAttribute("data-open", "false");

    titleEl = document.createElement("div");
    titleEl.className = "gloss-card__title";

    bodyEl = document.createElement("p");
    bodyEl.className = "gloss-card__body";

    var divider = document.createElement("hr");
    divider.className = "gloss-card__divider";

    moreEl = document.createElement("a");
    moreEl.className = "gloss-card__more";
    var moreLabel = document.createElement("span");
    moreLabel.className = "gloss-card__more-label";
    arrowSpan = document.createElement("span");
    arrowSpan.className = "gloss-card__arrow";
    arrowSpan.setAttribute("aria-hidden", "true");
    arrowSpan.innerHTML = "&rarr;";
    moreEl.appendChild(moreLabel);
    moreEl.appendChild(document.createTextNode(" "));
    moreEl.appendChild(arrowSpan);

    card.appendChild(titleEl);
    card.appendChild(bodyEl);
    card.appendChild(divider);
    card.appendChild(moreEl);

    // Keep the card open while the pointer is over it.
    card.addEventListener("mouseenter", cancelHide);
    card.addEventListener("mouseleave", scheduleHide);

    document.body.appendChild(card);
  }

  function fillCard(entry) {
    titleEl.textContent = entry.term;
    bodyEl.textContent = entry.short;
    var label = moreEl.querySelector(".gloss-card__more-label");
    if (entry.source === "wikipedia") {
      label.textContent = "Read on Wikipedia";
    } else {
      label.textContent = "Read more";
    }
    if (entry.url) {
      moreEl.href = entry.url;
      var external = /^https?:\/\//i.test(entry.url);
      if (external) {
        moreEl.target = "_blank";
        moreEl.rel = "noopener noreferrer";
      } else {
        moreEl.removeAttribute("target");
        moreEl.removeAttribute("rel");
      }
      moreEl.style.display = "";
    } else {
      moreEl.style.display = "none";
    }
  }

  function positionCard(termEl) {
    var rect = termEl.getBoundingClientRect();
    var scrollX = window.pageXOffset || document.documentElement.scrollLeft;
    var scrollY = window.pageYOffset || document.documentElement.scrollTop;
    var cardWidth = card.offsetWidth || 320;
    var cardHeight = card.offsetHeight || 120;
    var gap = 10;

    // Horizontal: align card left with the term, clamped to viewport.
    var left = rect.left + scrollX;
    var maxLeft = scrollX + document.documentElement.clientWidth - cardWidth - 12;
    var minLeft = scrollX + 12;
    if (left > maxLeft) left = maxLeft;
    if (left < minLeft) left = minLeft;

    // Vertical: below the term if it fits, else above.
    var spaceBelow = document.documentElement.clientHeight - rect.bottom;
    var placeAbove = spaceBelow < cardHeight + gap && rect.top > cardHeight + gap;
    var top;
    if (placeAbove) {
      top = rect.top + scrollY - cardHeight - gap;
      card.setAttribute("data-placement", "above");
    } else {
      top = rect.bottom + scrollY + gap;
      card.setAttribute("data-placement", "below");
    }

    // Point the arrow at the term center, clamped inside the card.
    var arrowLeft = rect.left + scrollX - left + rect.width / 2 - 8;
    if (arrowLeft < 12) arrowLeft = 12;
    if (arrowLeft > cardWidth - 24) arrowLeft = cardWidth - 24;
    card.style.setProperty("--gloss-arrow-left", arrowLeft + "px");

    card.style.left = left + "px";
    card.style.top = top + "px";
  }

  function showCard(termEl) {
    cancelHide();
    var entry = termEl.__glossEntry;
    if (!entry) return;
    activeTerm = termEl;
    fillCard(entry);
    // Make measurable before positioning.
    card.style.display = "block";
    positionCard(termEl);
    card.setAttribute("data-open", "true");
  }

  function hideCard() {
    card.setAttribute("data-open", "false");
    card.style.display = "none";
    activeTerm = null;
  }

  function scheduleHide() {
    cancelHide();
    hideTimer = window.setTimeout(hideCard, HIDE_DELAY_MS);
  }

  function cancelHide() {
    if (hideTimer) {
      window.clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function wrapTermInTextNode(textNode, entry, regex) {
    var text = textNode.nodeValue;
    var match = regex.exec(text);
    if (!match) return false;

    var before = text.slice(0, match.index);
    var hit = match[0]; // preserves original page casing
    var after = text.slice(match.index + hit.length);

    var frag = document.createDocumentFragment();
    if (before) frag.appendChild(document.createTextNode(before));

    var span = document.createElement("span");
    span.className = "gloss-term";
    span.setAttribute("tabindex", "0");
    span.setAttribute("role", "button");
    span.setAttribute("aria-describedby", "gloss-card-shared");
    span.setAttribute("aria-label", entry.term + ": glossary definition");
    span.textContent = hit;
    span.__glossEntry = entry;
    frag.appendChild(span);

    if (after) frag.appendChild(document.createTextNode(after));

    textNode.parentNode.replaceChild(frag, textNode);
    return true;
  }

  // For one term, wrap the first matching text node in each section.
  // Whole-word matcher for a term's aliases. An all-caps alias (CA, NA,
  // PA, TA, SC, PSC) is an acronym and matches its exact case only, so
  // "u of ca" or "n/a" in a contract description is never marked as
  // Career SES or Non-career SES. Other aliases match in any case.
  // Returns an object with exec(text), like a RegExp, giving the
  // earliest hit of either kind.
  function makeMatcher(aliases) {
    var ci = [];
    var cs = [];
    var seen = {};
    aliases.forEach(function (a) {
      var acronym = /[A-Z]/.test(a) && !/[a-z]/.test(a);
      var key = acronym ? a : a.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      (acronym ? cs : ci).push(escapeRegExp(a));
    });
    var res = [];
    if (ci.length) res.push(new RegExp("\\b(?:" + ci.join("|") + ")\\b", "i"));
    if (cs.length) res.push(new RegExp("\\b(?:" + cs.join("|") + ")\\b"));
    return {
      exec: function (text) {
        var best = null;
        res.forEach(function (re) {
          var m = re.exec(text);
          if (m && (!best || m.index < best.index)) best = m;
        });
        return best;
      }
    };
  }

  function markTerm(root, entry) {
    var aliases = entry.aliases && entry.aliases.length ? entry.aliases : [entry.term];
    var matcher = makeMatcher(aliases);

    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (insideSkipped(node)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    // Snapshot candidate nodes first (wrapping mutates the tree).
    var candidates = [];
    var n;
    while ((n = walker.nextNode())) {
      if (matcher.exec(n.nodeValue)) candidates.push(n);
    }

    var markedSections = [];
    candidates.forEach(function (node) {
      if (!node.parentNode) return; // already replaced
      var sec = sectionOf(node);
      if (markedSections.indexOf(sec) !== -1) return; // one mark per section
      if (wrapTermInTextNode(node, entry, matcher)) {
        markedSections.push(sec);
      }
    });
  }

  function attachDelegatedHandlers(root) {
    // Hover / focus reveal, delegated so we bind once.
    root.addEventListener("mouseover", function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains("gloss-term")) {
        showCard(t);
      }
    });
    root.addEventListener("mouseout", function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains("gloss-term")) {
        scheduleHide();
      }
    });
    root.addEventListener("focusin", function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains("gloss-term")) {
        showCard(t);
      }
    });
    root.addEventListener("focusout", function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains("gloss-term")) {
        scheduleHide();
      }
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && card && card.getAttribute("data-open") === "true") {
        hideCard();
        if (activeTerm && typeof activeTerm.blur === "function") activeTerm.blur();
      }
    });

    // Outside click dismiss.
    document.addEventListener("click", function (e) {
      if (!card || card.getAttribute("data-open") !== "true") return;
      var t = e.target;
      if (card.contains(t)) return;
      if (t && t.classList && t.classList.contains("gloss-term")) return;
      hideCard();
    });

    // Reposition if the card is open during scroll/resize.
    window.addEventListener("scroll", function () {
      if (activeTerm && card.getAttribute("data-open") === "true") {
        positionCard(activeTerm);
      }
    }, true);
    window.addEventListener("resize", function () {
      if (activeTerm && card.getAttribute("data-open") === "true") {
        positionCard(activeTerm);
      }
    });
  }

  function init() {
    var scanRoot = document.querySelector("main") || document.body;
    if (!scanRoot) return;

    fetch(GLOSSARY_URL, { credentials: "same-origin" })
      .then(function (res) {
        if (!res.ok) throw new Error("glossary fetch failed: " + res.status);
        return res.json();
      })
      .then(function (data) {
        var terms = (data && data.terms) || [];
        if (!terms.length) return;
        buildCard();
        // Longer terms first so "Plum Book" wins over a bare "PA" fragment.
        terms.sort(function (a, b) {
          return (b.term || "").length - (a.term || "").length;
        });

        function scan() {
          terms.forEach(function (entry) {
            try {
              markTerm(scanRoot, entry);
            } catch (err) {
              /* never let one bad term break the page */
            }
          });
        }

        scan();
        attachDelegatedHandlers(document);

        // Much of this page is rendered by JS after data loads (e.g.
        // state-plum.js writes the "... Plum Book Data" subhead and the whole
        // bureau table well after DOMContentLoaded). A one-shot scan therefore
        // misses the terms that matter most. Re-scan when the subtree changes.
        // markTerm is idempotent (it skips text already inside a .gloss-term),
        // so re-running is safe. Debounce so a burst of DOM writes triggers one
        // pass, and ignore mutations we caused ourselves (wrapping a term is a
        // DOM change) to avoid a feedback loop.
        if (typeof MutationObserver === "function") {
          var rescanTimer = null;
          var observing = true;
          var observer = new MutationObserver(function (records) {
            var meaningful = records.some(function (r) {
              for (var i = 0; i < r.addedNodes.length; i++) {
                var node = r.addedNodes[i];
                // Skip nodes that are (or are inside) our own gloss markup.
                if (node.nodeType === 1 && node.classList &&
                    (node.classList.contains("gloss-term") ||
                     node.classList.contains("gloss-card"))) {
                  continue;
                }
                return true;
              }
              return false;
            });
            if (!meaningful) return;
            if (rescanTimer) window.clearTimeout(rescanTimer);
            rescanTimer = window.setTimeout(function () {
              if (!observing) return;
              observer.disconnect();
              scan();
              observer.observe(scanRoot, { childList: true, subtree: true });
            }, 150);
          });
          observer.observe(scanRoot, { childList: true, subtree: true });
        }
      })
      .catch(function () {
        /* glossary is a progressive enhancement: fail silently */
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
