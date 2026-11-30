/**
 * USASpending.gov Data Display Module
 * Displays federal agency budget data from USASpending API
 */

/**
 * Format currency for display
 */
function formatBudget(amount) {
    if (!amount) return 'N/A';
    if (amount >= 1e12) return `$${(amount / 1e12).toFixed(2)}T`;
    if (amount >= 1e9) return `$${(amount / 1e9).toFixed(1)}B`;
    if (amount >= 1e6) return `$${(amount / 1e6).toFixed(1)}M`;
    return `$${amount.toLocaleString()}`;
}

/**
 * Calculate year-over-year change
 */
function calculateYoY(current, previous) {
    if (!current || !previous) return null;
    return ((current - previous) / previous * 100).toFixed(1);
}

/**
 * Load and render spending data
 */
async function loadSpendingData(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    try {
        const response = await fetch('data/usaspending_summary.json');
        if (!response.ok) {
            throw new Error(`Failed to load spending data: ${response.status}`);
        }
        const data = await response.json();
        renderSpendingCards(container, data);
    } catch (error) {
        console.warn('Could not load spending data:', error);
        container.innerHTML = '<p class="text-gray-500">Spending data unavailable</p>';
    }
}

/**
 * Render spending cards for tracked agencies
 *
 * PM.17 (2026-07-20 stakeholder call): an OMB reader saw "FY2025 Budget"
 * and read enacted appropriations; the measure here is USASpending total
 * budgetary resources (appropriations + carryover + multi-year + revolving
 * funds), which runs far larger. Cards must name the measure, and a
 * pulldown lets appropriations-eyes switch to obligations.
 */
const SPENDING_MEASURES = {
    budget: {
        cardLabel: 'FY2025 Budgetary Resources',
        selectLabel: 'Total Budgetary Resources',
    },
    obligated: {
        cardLabel: 'FY2025 Obligations',
        selectLabel: 'Obligations',
    },
    outlayed: {
        cardLabel: 'FY2025 Outlays',
        selectLabel: 'Outlays',
    },
};

function renderSpendingCards(container, data, measure) {
    const agencies = data.agencies;
    measure = SPENDING_MEASURES[measure] ? measure : 'budget';
    const m = SPENDING_MEASURES[measure];

    const sortedAgencies = Object.entries(agencies)
        .map(([id, info]) => ({
            id,
            name: getAgencyName(id),
            current: info.fiscal_years?.['2025']?.[measure] || 0,
            prior: info.fiscal_years?.['2024']?.[measure] || 0
        }))
        .sort((a, b) => b.current - a.current);

    const html = `
        <div style="margin-bottom: 12px;">
            <label for="spending-measure-select" style="font-size: 13px; color: #6b7280; margin-right: 8px;">Measure:</label>
            <select id="spending-measure-select" style="font-size: 13px; padding: 4px 8px; border: 1px solid #d1d5db; border-radius: 6px; background: #ffffff; color: #1a1a1a;">
                ${Object.entries(SPENDING_MEASURES).map(([key, spec]) =>
                    `<option value="${key}"${key === measure ? ' selected' : ''}>${spec.selectLabel}</option>`
                ).join('')}
            </select>
        </div>
        <div class="spending-grid">
            ${sortedAgencies.map(agency => {
                const yoy = calculateYoY(agency.current, agency.prior);
                const yoyClass = yoy > 0 ? 'positive' : yoy < 0 ? 'negative' : '';
                const yoySign = yoy > 0 ? '+' : '';
                return `
                    <div class="spending-card">
                        <div class="spending-agency">${agency.name}</div>
                        <div class="spending-amount">${formatBudget(agency.current)}</div>
                        <div class="spending-label">${m.cardLabel}</div>
                        ${yoy !== null ? `<div class="spending-change ${yoyClass}">${yoySign}${yoy}% YoY</div>` : ''}
                    </div>
                `;
            }).join('')}
        </div>
        <div id="spending-provenance-container" style="position: relative; min-height: 24px;"></div>
    `;

    container.innerHTML = html;

    const measureSelect = document.getElementById('spending-measure-select');
    if (measureSelect) {
        measureSelect.addEventListener('change', function () {
            renderSpendingCards(container, data, this.value);
        });
    }

    // Add enhanced provenance badge with temporal health and authority tier
    const provenanceContainer = document.getElementById('spending-provenance-container');
    if (provenanceContainer && window.ProvenanceBadge) {
        const fetchedDate = new Date(data.fetched_at);
        const daysSinceCollection = Math.floor((new Date() - fetchedDate) / (1000 * 60 * 60 * 24));

        // Enhanced badge with Phase 1 features
        window.ProvenanceBadge.createUSASpendingBadge(provenanceContainer, {
            collectedAt: data.fetched_at,
            fiscalYear: '2025',
            temporalHealth: daysSinceCollection <= 7 ? 'high' : daysSinceCollection <= 30 ? 'medium' : 'caution',
            notes: `Budget data for ${sortedAgencies.length} agencies. Last refresh: ${fetchedDate.toLocaleDateString()}`,
            conflicts: [] // No conflicts for single-source display
        });
    }
}

/**
 * Get friendly agency name
 */
function getAgencyName(id) {
    const names = {
        state: 'State',
        va: 'Veterans Affairs',
        doj: 'Justice',
        ag: 'Agriculture',
        commerce: 'Commerce',
        hhs: 'HHS',
        education: 'Education',
        dhs: 'Homeland Security'
    };
    return names[id] || id.toUpperCase();
}

// Auto-initialize if container exists
document.addEventListener('DOMContentLoaded', () => {
    loadSpendingData('spending-container');
});
