// Packed bubble chart for contract spending categories and contractors
// Uses D3 pack layout to show aggregated spending across all 8 agencies

(function() {
    'use strict';

    let contractData = null;
    let categoriesData = null;
    let contractorsData = null;
    let currentView = 'categories';

    // Color palette for bubbles (distinct from agency colors used elsewhere)
    const BUBBLE_COLORS = [
        '#2563eb', '#7c3aed', '#0891b2', '#059669', '#d97706',
        '#dc2626', '#4f46e5', '#0d9488', '#ca8a04', '#be185d',
        '#6366f1', '#14b8a6', '#f59e0b', '#ef4444', '#8b5cf6',
        '#06b6d4', '#10b981', '#f97316', '#e11d48', '#a855f7'
    ];

    function formatDollars(amount) {
        if (amount >= 1e12) return '$' + (amount / 1e12).toFixed(1) + 'T';
        if (amount >= 1e9) return '$' + (amount / 1e9).toFixed(1) + 'B';
        if (amount >= 1e6) return '$' + (amount / 1e6).toFixed(0) + 'M';
        if (amount >= 1e3) return '$' + (amount / 1e3).toFixed(0) + 'K';
        return '$' + amount.toFixed(0);
    }

    function shortenName(name, maxLen) {
        if (name.length <= maxLen) return name;
        const shortened = name.slice(0, maxLen - 1);
        const lastSpace = shortened.lastIndexOf(' ');
        if (lastSpace > maxLen * 0.5) return shortened.slice(0, lastSpace) + '…';
        return shortened + '…';
    }

    // Clean up PSC category names (they're often verbose)
    function cleanCategoryName(name) {
        return name
            .replace(/^SUPPORT- PROFESSIONAL: /, '')
            .replace(/^IT AND TELECOM - /, 'IT: ')
            .replace(/^CONSTRUCTION OF /, '')
            .replace(/^MAINT\/REPAIR\/REBUILD OF /, 'Maint: ')
            .replace(/^TRANSPORTATION\/TRAVEL\/RELOCATION- /, 'Transport: ')
            .replace(/ \(LABOR\)$/, '')
            .replace(/ SERVICES$/, ' Svc')
            .split(' ')
            .map(w => w.charAt(0) + w.slice(1).toLowerCase())
            .join(' ');
    }

    function aggregateCategories(data) {
        const byCode = {};
        Object.values(data.agencies).forEach(agency => {
            (agency.spending_by_category || []).forEach(cat => {
                if (!byCode[cat.code]) {
                    byCode[cat.code] = { name: cleanCategoryName(cat.name), code: cat.code, value: 0 };
                }
                byCode[cat.code].value += cat.amount;
            });
        });
        return Object.values(byCode)
            .sort((a, b) => b.value - a.value)
            .slice(0, 20);
    }

    function aggregateContractors(data) {
        const byName = {};
        Object.values(data.agencies).forEach(agency => {
            (agency.top_contractors || []).forEach(c => {
                const key = c.name.toUpperCase().trim();
                if (!byName[key]) {
                    byName[key] = { name: c.name, value: 0, agencies: 0 };
                }
                byName[key].value += c.amount;
                byName[key].agencies += 1;
            });
        });
        return Object.values(byName)
            .sort((a, b) => b.value - a.value)
            .slice(0, 20);
    }

    function renderPackedBubbles(items, label) {
        const container = document.getElementById('packed-bubble-container');
        const summaryEl = document.getElementById('packed-bubble-summary');
        if (!container || typeof d3 === 'undefined') return;

        const width = container.clientWidth || 600;
        const height = Math.max(400, Math.min(500, width * 0.55));

        const root = d3.hierarchy({ children: items })
            .sum(d => d.value || 0)
            .sort((a, b) => (b.value || 0) - (a.value || 0));

        const pack = d3.pack()
            .size([width, height])
            .padding(4);

        pack(root);

        const totalValue = items.reduce((s, d) => s + d.value, 0);

        // Clear and build SVG
        container.innerHTML = '';
        const svg = d3.select(container)
            .append('svg')
            .attr('width', width)
            .attr('height', height)
            .style('font-family', 'Inter, -apple-system, BlinkMacSystemFont, sans-serif');

        // Tooltip
        let tooltip = d3.select('#packed-bubble-tooltip');
        if (tooltip.empty()) {
            tooltip = d3.select('body').append('div')
                .attr('id', 'packed-bubble-tooltip')
                .style('position', 'absolute')
                .style('padding', '8px 12px')
                .style('background', 'rgba(30,42,55,0.95)')
                .style('color', 'white')
                .style('border-radius', '6px')
                .style('font-size', '12px')
                .style('pointer-events', 'none')
                .style('opacity', 0)
                .style('z-index', 1000)
                .style('max-width', '280px')
                .style('line-height', '1.4');
        }

        const nodes = svg.selectAll('g')
            .data(root.leaves())
            .join('g')
            .attr('transform', d => `translate(${d.x},${d.y})`);

        // Circles with color by index
        nodes.append('circle')
            .attr('r', d => d.r)
            .attr('fill', (d, i) => BUBBLE_COLORS[i % BUBBLE_COLORS.length])
            .attr('opacity', 0.85)
            .attr('stroke', 'white')
            .attr('stroke-width', 1.5)
            .style('cursor', 'pointer')
            .on('mouseover', function(event, d) {
                d3.select(this).attr('opacity', 1).attr('stroke-width', 2.5);
                const pct = totalValue > 0 ? ((d.data.value / totalValue) * 100).toFixed(1) : 0;
                let html = `<strong>${d.data.name}</strong><br>${formatDollars(d.data.value)} (${pct}% of the ${items.length} shown)`;
                if (d.data.code) html += `<br><span style="opacity:0.7">PSC: ${d.data.code}</span>`;
                if (d.data.agencies) html += `<br><span style="opacity:0.7">${d.data.agencies} ${d.data.agencies === 1 ? 'agency' : 'agencies'}</span>`;
                tooltip.html(html)
                    .style('opacity', 1)
                    .style('left', (event.pageX + 14) + 'px')
                    .style('top', (event.pageY - 12) + 'px');
            })
            .on('mousemove', function(event) {
                tooltip.style('left', (event.pageX + 14) + 'px')
                    .style('top', (event.pageY - 12) + 'px');
            })
            .on('mouseout', function() {
                d3.select(this).attr('opacity', 0.85).attr('stroke-width', 1.5);
                tooltip.style('opacity', 0);
            });

        // Labels inside circles (only if radius large enough for text)
        nodes.filter(d => d.r > 30)
            .append('text')
            .attr('text-anchor', 'middle')
            .attr('dy', '-0.3em')
            .attr('font-size', d => Math.min(12, d.r / 4))
            .attr('font-weight', '600')
            .attr('fill', 'white')
            .attr('pointer-events', 'none')
            .text(d => shortenName(d.data.name, Math.floor(d.r / 3.5)));

        // Amount label below name
        nodes.filter(d => d.r > 30)
            .append('text')
            .attr('text-anchor', 'middle')
            .attr('dy', '1.1em')
            .attr('font-size', d => Math.min(10, d.r / 4.5))
            .attr('fill', 'rgba(255,255,255,0.85)')
            .attr('pointer-events', 'none')
            .text(d => formatDollars(d.data.value));

        // Bubbles too small for an inside label get none; their name and
        // amount are in the hover tooltip. Labels drawn below small bubbles
        // ran over their neighbors (UX.11, outside reviewer, 2026-11-21).

        // Summary
        if (summaryEl) {
            const top3 = items.slice(0, 3).map(d => `${shortenName(d.name, 25)} (${formatDollars(d.value)})`).join(', ');
            summaryEl.textContent = `${items.length} ${label}, ${formatDollars(totalValue)} total. Largest: ${top3}.`;
        }
    }

    function setActiveToggle(activeView) {
        // Class, not inline styles, so the selected state matches the other two
        // segmented toggles and lives in css/styles.css (VQA H4).
        document.querySelectorAll('.bubble-toggle').forEach(btn => {
            const isActive = btn.dataset.view === activeView;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
    }

    function switchView(view) {
        currentView = view;
        setActiveToggle(view);
        if (view === 'categories' && categoriesData) {
            renderPackedBubbles(categoriesData, 'spending categories');
        } else if (view === 'contractors' && contractorsData) {
            renderPackedBubbles(contractorsData, 'contractors');
        }
    }

    async function init() {
        try {
            const resp = await fetch('data/usaspending_contracts.json');
            contractData = await resp.json();
            const yearEl = document.getElementById('packed-bubble-year');
            if (yearEl && contractData.fiscal_year) yearEl.textContent = `FY${contractData.fiscal_year}`;
            categoriesData = aggregateCategories(contractData);
            contractorsData = aggregateContractors(contractData);

            // Set up toggle buttons
            document.querySelectorAll('.bubble-toggle').forEach(btn => {
                btn.addEventListener('click', () => switchView(btn.dataset.view));
            });

            // Render default view
            switchView('categories');

            // Handle window resize
            let resizeTimer;
            window.addEventListener('resize', () => {
                clearTimeout(resizeTimer);
                resizeTimer = setTimeout(() => switchView(currentView), 250);
            });
        } catch (err) {
            console.error('Failed to load contract data for packed bubbles:', err);
        }
    }

    // Initialize when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
