/**
 * Federal Workforce Analysis Application (federal-analysis.html)
 * Displays OPM workforce data with multiple views: category, severity,
 * top reductions, and all-agencies table. (The Staffing Trends tab, three
 * agencies hand-compiled in data/fedscope_trends.json, was removed in batch B2b
 * of [internal note, not in this copy]; headcount over time for the 24 CFO Act agencies
 * is on workforce-changes.html.)
 *
 * 746 lines, page-level controller. The cleanest example of the
 * page-controller pattern in this codebase; copy this when building
 * a new page.
 *
 * NAVIGATION:
 *   GLOBAL STATE + USERNAME ... line 23
 *   ENTRY + DATA LOADING ...... line 58
 *   VIEW SWITCHER ............. line 118
 *   VIEW RENDERERS ............ line 226  (category, severity, top-cuts, all)
 *   AGENCY CARD HELPERS ....... line 416
 *   INTERACTION HANDLERS ...... line 638  (toggle, search, sort)
 *   EVENT WIRING + UTILITIES .. line 726
 *   DOMContentLoaded entry .... bottom of file
 */

// Global state
let federalData = {
    agencies: [],
    categories: [],
    severity_levels: [],
    stats: {},
    filteredAgencies: []
};

// Ticket 2.2.1 (PM alignment 2026-06-23): default view is All Agencies.
let currentView = 'all';
let searchTimer;

/**
 * Display username from cookie
 */
function displayUsername() {
    try {
        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_display='));
        if (!cookie) return;

        const displayName = decodeURIComponent(cookie.split('=')[1]);

        const displayElement = document.getElementById('user-display');
        if (displayElement && displayName) {
            displayElement.textContent = displayName;
        }
    } catch (error) {
        console.warn('Failed to read display name:', error);
    }
}

/**
 * Initialize application
 */

// ============================================================================
// ENTRY + DATA LOADING
// ============================================================================
async function init() {
    try {
        displayUsername();
        await loadData();
        switchView('all');  // Default view = All Agencies (ticket 2.2.1)
        setupEventListeners();
    } catch (error) {
        console.error('Error initializing federal app:', error);
        showError('Failed to initialize federal workforce view: ' + (error && error.message ? error.message : error));
    }
}

/**
 * Load JSON data
 */
async function loadData() {
    try {
        // Load main workforce data
        const response = await fetch('data/federal_workforce.json');
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data = await response.json();

        // NEXT 69 / plan B1: CFO Act agencies keep their own entries; the
        // select independent agencies fold into one "Other agencies" entry
        // (js/shared/workforce-grouping.js). Totals in data.stats are
        // unchanged by the grouping.
        const G = window.WorkforceGrouping;
        const rows = G.groupOtherAgencies(data.agencies);
        federalData.agencies = rows;
        federalData.categories = G.buildCategories(rows);
        federalData.severity_levels = G.buildSeverityLevels(rows);
        federalData.stats = data.stats;
        federalData.filteredAgencies = rows;
        renderAgencySetNote(rows);

        console.log('Loaded federal workforce data:', {
            agencies: federalData.agencies.length,
            categories: federalData.categories.length,
            severity_levels: federalData.severity_levels.length
        });

    } catch (error) {
        console.error('Error loading data:', error);
        throw error;
    }
}

/**
 * Render overview stats
 */

// ============================================================================
// VIEW SWITCHER
// ============================================================================
/**
 * Fill the two data-driven parts of the Workforce Changes paragraph: the month
 * the data runs through, and the agencies the "Other agencies" entry combines.
 */
function renderAgencySetNote(rows) {
    const month = document.getElementById('workforce-through-month');
    if (month && federalData.stats.current_month) {
        month.textContent = federalData.stats.current_month;
    }
    const note = document.getElementById('workforce-other-note');
    const other = rows.find(r => r.is_other);
    if (!note || !other) return;
    const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
    const count = words[other.members.length] || other.members.length;
    // FedScope abbreviates this one agency's name.
    const names = other.members.map(n => titleCaseName(n).replace(/^Admin /, 'Administrative '));
    note.textContent = `${count} of which are included in this data: ${names.join(', ')}.`;
}

/** "SECURITIES AND EXCHANGE COMMISSION" -> "Securities and Exchange Commission". */
function titleCaseName(name) {
    const small = new Set(['and', 'of', 'the', 'for']);
    return name.toLowerCase().split(' ').map((w, i) =>
        (i > 0 && small.has(w)) ? w : (w === 'u.s.' ? 'U.S.' : w.charAt(0).toUpperCase() + w.slice(1))
    ).join(' ');
}

/**
 * Switch between views
 */
function switchView(viewName) {
    currentView = viewName;

    // Update tab active states (scoped to the .view-tabs container so
    // we don't accidentally clobber unrelated .view-tab elements
    // elsewhere on the page — see d17d39d for the org_hierarchy case
    // where this exact bug stripped .active from view-mode pills.)
    document.querySelectorAll('.view-tabs .view-tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.view === viewName);
    });

    // Update title
    const titleMap = {
        'category': 'By Functional Category',
        'severity': 'Magnitude of Change',
        'top-reductions': 'Largest Reductions (%)',
        'top-cuts': 'Largest Reductions (Total)',
        'all': 'All Agencies'
    };
    document.getElementById('data-title').textContent = titleMap[viewName] || 'Data View';

    // Render appropriate view
    switch(viewName) {
        case 'category':
            renderCategoryView();
            break;
        case 'severity':
            renderSeverityView();
            break;
        case 'top-reductions':
            renderTopReductions(20);
            break;
        case 'top-cuts':
            renderTopCuts(20);
            break;
        case 'all':
            renderAllAgencies();
            break;
    }

    // Update chart
    updateChart();
}

/**
 * Toggle data display section visibility
 */
function toggleDataDisplay() {
    var content = document.getElementById('data-display-content');
    var label = document.getElementById('data-display-toggle-label');
    var chevron = document.getElementById('data-display-chevron');
    if (!content) return;

    if (content.style.display === 'none') {
        content.style.display = '';
        label.textContent = 'Hide agency details';
        chevron.style.transform = 'rotate(180deg)';
    } else {
        content.style.display = 'none';
        label.textContent = 'Show agency details';
        chevron.style.transform = '';
    }
}

/**
 * Render category view (hierarchical by function)
 */

// ============================================================================
// VIEW RENDERERS (category, severity, top-cuts, all)
// ============================================================================
function renderCategoryView() {
    const container = document.getElementById('data-content');

    const html = federalData.categories.map(cat => {
        const agenciesInCategory = federalData.filteredAgencies.filter(a => a.category === cat.name);
        if (agenciesInCategory.length === 0) return '';

        const catId = sanitizeId(cat.name);

        return `
            <div class="category-section mb-6 bg-white border border-gray-300 rounded-lg overflow-hidden shadow-sm">
                <div class="category-header p-4 bg-gray-50 cursor-pointer hover:bg-gray-100 transition-colors"
                     data-action="toggleCategory" data-target-id="${catId}">
                    <div class="flex items-start justify-between">
                        <div class="flex-1">
                            <h3 class="text-lg font-bold text-nsf-blue">${escapeHtml(cat.name)}</h3>
                            <p class="text-sm text-gray-600 mt-1">${cat.agencies} agencies</p>
                        </div>
                        <div class="flex items-center gap-6">
                            <div class="text-center">
                                <div class="text-xs text-gray-500">Total Workforce</div>
                                <div class="text-sm font-semibold text-gray-700">${cat.total_jan_2025.toLocaleString()}</div>
                            </div>
                            <div class="text-center">
                                <div class="text-xs text-gray-500">Change</div>
                                <div class="text-sm font-semibold ${cat.total_change < 0 ? 'text-status-red' : 'text-status-green'}">
                                    ${cat.total_change.toLocaleString()} (${cat.percent_change.toFixed(1)}%)
                                </div>
                            </div>
                            <svg class="icon-chevron w-5 h-5 text-gray-500 transform transition-transform" id="chevron-${catId}" viewBox="0 0 24 24">
                                <path fill="currentColor" d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z"/>
                            </svg>
                        </div>
                    </div>
                </div>
                <div class="category-content" id="category-${catId}">
                    <div class="p-4 space-y-3">
                        ${renderAgencyList(agenciesInCategory)}
                    </div>
                </div>
            </div>
        `;
    }).join('');

    container.innerHTML = html;
}

/**
 * Render severity view
 */
function renderSeverityView() {
    const container = document.getElementById('data-content');

    const severityOrder = [
        '>30% Decrease',
        '20-30% Decrease',
        '10-20% Decrease',
        '5-10% Decrease',
        '<5% Decrease',
        'Stable/Increase'
    ];

    const html = severityOrder.map(level => {
        const levelData = federalData.severity_levels.find(s => s.level === level);
        if (!levelData) return '';

        const agenciesInLevel = federalData.filteredAgencies.filter(a => a.severity === level);
        if (agenciesInLevel.length === 0) return '';

        const levelId = sanitizeId(level);
        const emoji = level.includes('>30%') ? '🔴' :
                     level.includes('20-30%') ? '🔴' :
                     level.includes('10-20%') ? '🟠' :
                     level.includes('5-10%') ? '🟡' :
                     level.includes('<5%') ? '🟢' : '📈';

        return `
            <div class="severity-section mb-6 bg-white border border-gray-300 rounded-lg overflow-hidden shadow-sm">
                <div class="severity-header p-4 bg-gray-50 cursor-pointer hover:bg-gray-100 transition-colors"
                     data-action="toggleCategory" data-target-id="${levelId}">
                    <div class="flex items-start justify-between">
                        <div>
                            <h3 class="text-lg font-bold text-nsf-navy">
                                <span class="text-2xl mr-2">${emoji}</span>
                                ${escapeHtml(level)}
                            </h3>
                            <p class="text-sm text-gray-600 mt-1">${agenciesInLevel.length} agencies</p>
                        </div>
                        <svg class="icon-chevron w-5 h-5 text-gray-500 transform transition-transform" id="chevron-${levelId}" viewBox="0 0 24 24">
                            <path fill="currentColor" d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z"/>
                        </svg>
                    </div>
                </div>
                <div class="category-content" id="category-${levelId}">
                    <div class="p-4 space-y-3">
                        ${renderAgencyList(agenciesInLevel)}
                    </div>
                </div>
            </div>
        `;
    }).join('');

    container.innerHTML = html;
}

/**
 * Render top reductions by percentage
 */
function renderTopReductions(n) {
    const sorted = [...federalData.filteredAgencies]
        .filter(a => a.percent_change < 0)
        .sort((a, b) => a.percent_change - b.percent_change)
        .slice(0, n);

    renderAgencyCards(sorted);
}

/**
 * Render largest absolute cuts
 */
function renderTopCuts(n) {
    const sorted = [...federalData.filteredAgencies]
        .filter(a => a.change < 0)
        .sort((a, b) => a.change - b.change)
        .slice(0, n);

    renderAgencyCards(sorted);
}

/**
 * Render all agencies (sortable table)
 */
function renderAllAgencies() {
    const container = document.getElementById('data-content');

    const html = `
        <div class="bg-white border border-gray-300 rounded-lg overflow-hidden shadow-sm">
            <div class="overflow-x-auto">
                <table class="w-full text-sm">
                    <thead class="bg-gray-50">
                        <tr class="text-left">
                            <th class="p-3 text-gray-600 font-semibold cursor-pointer hover:text-nsf-blue" data-action="sortTable" data-column="department">
                                Department
                            </th>
                            <th class="p-3 text-gray-600 font-semibold text-center cursor-pointer hover:text-nsf-blue" data-action="sortTable" data-column="base">
                                Jan 2025
                            </th>
                            <th class="p-3 text-gray-600 font-semibold text-center cursor-pointer hover:text-nsf-blue" data-action="sortTable" data-column="nov">
                                ${federalData.stats.current_month}
                            </th>
                            <th class="p-3 text-gray-600 font-semibold text-center cursor-pointer hover:text-nsf-blue" data-action="sortTable" data-column="change">
                                Change
                            </th>
                            <th class="p-3 text-gray-600 font-semibold text-center cursor-pointer hover:text-nsf-blue" data-action="sortTable" data-column="percent">
                                %
                            </th>
                            <th class="p-3 text-gray-600 font-semibold">Category</th>
                        </tr>
                    </thead>
                    <tbody id="table-body">
                        ${federalData.filteredAgencies.map(agency => `
                            <tr class="border-t border-gray-200 hover:bg-gray-50 transition-colors">
                                <td class="p-3 text-gray-800">${escapeHtml(agency.department)}</td>
                                <td class="p-3 text-center text-gray-700">${agency.jan_2025.toLocaleString()}</td>
                                <td class="p-3 text-center text-gray-700">${agency.current.toLocaleString()}</td>
                                <td class="p-3 text-center ${agency.change < 0 ? 'text-status-red' : 'text-status-green'} font-semibold">
                                    ${agency.change.toLocaleString()}
                                </td>
                                <td class="p-3 text-center ${agency.change < 0 ? 'text-status-red' : 'text-status-green'} font-semibold">
                                    ${agency.percent_change.toFixed(1)}%
                                </td>
                                <td class="p-3 text-nsf-blue text-xs">${escapeHtml(agency.category)}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;

    container.innerHTML = html;
}

/**
 * Render individual agency cards in horizontal grid
 */

// ============================================================================
// AGENCY CARD HELPERS
// ============================================================================
function renderAgencyCards(agencies) {
    const container = document.getElementById('data-content');

    // Calculate summary stats
    const totalBase = agencies.reduce((sum, a) => sum + a.jan_2025, 0);
    const totalNov = agencies.reduce((sum, a) => sum + a.current, 0);
    const totalChange = totalNov - totalBase;
    const avgChange = agencies.length > 0
        ? (agencies.reduce((sum, a) => sum + a.percent_change, 0) / agencies.length).toFixed(1)
        : 0;

    const html = `
        <div class="summary-sentence" style="margin-bottom: 20px;">
            <p><strong>${agencies.length} agencies</strong> with ${totalBase.toLocaleString()} total employees (Jan 2025).
            Net change: <span style="color: ${totalChange < 0 ? '#dc2626' : '#22c55e'};">${totalChange.toLocaleString()}</span>
            (avg ${avgChange}% per agency).</p>
        </div>
        <div class="org-card-grid">
            ${agencies.map(agency => renderAgencyCard(agency)).join('')}
        </div>
    `;

    container.innerHTML = html || '<p class="text-gray-600">No agencies match the current filter.</p>';
}

/**
 * Render a single agency card
 */
function renderAgencyCard(agency) {
    // No colored left bar (UX.9, outside reviewer, 2026-11-21): the
    // colored change figure below already shows direction and size.
    return `
        <div class="org-card">
            <div class="org-card-title">${escapeHtml(truncateName(agency.department, 40))}</div>
            <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 8px;">${escapeHtml(agency.category)}</div>
            <div class="org-card-meta">
                <div class="org-card-stat">
                    <span class="org-card-stat-label">Jan 2025</span>
                    <span class="org-card-stat-value">${agency.jan_2025.toLocaleString()}</span>
                </div>
                <div class="org-card-stat">
                    <span class="org-card-stat-label">${federalData.stats.current_month}</span>
                    <span class="org-card-stat-value">${agency.current.toLocaleString()}</span>
                </div>
            </div>
            <div style="margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border, #e5e7eb);">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <span style="font-size: 13px; color: var(--text-muted);">Change</span>
                    <span style="font-size: 1.1rem; font-weight: 700; color: ${agency.change < 0 ? '#dc2626' : '#22c55e'};">
                        ${agency.change.toLocaleString()} (${agency.percent_change.toFixed(1)}%)
                    </span>
                </div>
            </div>
        </div>
    `;
}

/**
 * Render agency list (for expandable sections)
 */
function renderAgencyList(agencies) {
    return agencies.map(agency => `
        <div class="flex items-center justify-between p-3 bg-gray-50 rounded border border-gray-200 hover:border-gray-400 transition-colors">
            <div class="flex-1">
                <div class="text-gray-800 font-medium">${escapeHtml(agency.department)}</div>
                <div class="text-xs text-gray-500 mt-1">${escapeHtml(agency.severity)}</div>
            </div>
            <div class="grid grid-cols-3 gap-3 text-center text-xs">
                <div>
                    <div class="text-gray-500">Jan 2025</div>
                    <div class="text-gray-700 font-semibold">${agency.jan_2025.toLocaleString()}</div>
                </div>
                <div>
                    <div class="text-gray-500">${federalData.stats.current_month}</div>
                    <div class="text-gray-700 font-semibold">${agency.current.toLocaleString()}</div>
                </div>
                <div>
                    <div class="text-gray-500">Change</div>
                    <div class="${agency.change < 0 ? 'text-status-red' : 'text-status-green'} font-semibold">
                        ${agency.change.toLocaleString()}<br/>
                        (${agency.percent_change.toFixed(1)}%)
                    </div>
                </div>
            </div>
        </div>
    `).join('');
}

/**
 * Toggle category/severity section
 */

// ============================================================================
// INTERACTION HANDLERS (toggle, search, sort)
// ============================================================================
function toggleCategory(id) {
    const content = document.getElementById(`category-${id}`);
    const chevron = document.getElementById(`chevron-${id}`);

    if (!content || !chevron) return;

    if (content.classList.contains('show')) {
        content.classList.remove('show');
        chevron.style.transform = '';
    } else {
        content.classList.add('show');
        chevron.style.transform = 'rotate(180deg)';
    }
}

/**
 * Handle search
 */
function handleSearch(searchTerm) {
    if (!searchTerm || searchTerm.trim() === '') {
        federalData.filteredAgencies = federalData.agencies;
    } else {
        const term = searchTerm.toLowerCase().trim();
        federalData.filteredAgencies = federalData.agencies.filter(a =>
            a.department.toLowerCase().includes(term) ||
            (a.members || []).some(n => n.toLowerCase().includes(term)) ||
            a.category.toLowerCase().includes(term) ||
            a.severity.toLowerCase().includes(term)
        );
    }

    switchView(currentView);
}

/**
 * Sort table
 */
let tableSortOrder = {};
function sortTable(column) {
    const order = tableSortOrder[column] || 'asc';
    tableSortOrder[column] = order === 'asc' ? 'desc' : 'asc';

    federalData.filteredAgencies.sort((a, b) => {
        let aVal, bVal;

        switch(column) {
            case 'department':
                aVal = a.department;
                bVal = b.department;
                break;
            case 'base':
                aVal = a.jan_2025;
                bVal = b.jan_2025;
                break;
            case 'nov':
                aVal = a.current;
                bVal = b.current;
                break;
            case 'change':
                aVal = a.change;
                bVal = b.change;
                break;
            case 'percent':
                aVal = a.percent_change;
                bVal = b.percent_change;
                break;
            default:
                return 0;
        }

        if (typeof aVal === 'string') {
            return tableSortOrder[column] === 'asc' ?
                aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
        } else {
            return tableSortOrder[column] === 'asc' ?
                aVal - bVal : bVal - aVal;
        }
    });

    renderAllAgencies();
}

/**
 * Setup event listeners
 */

// ============================================================================
// EVENT WIRING + UTILITIES
// ============================================================================
function setupEventListeners() {
    // View tab clicks (scoped to .view-tabs so we don't bind switchView
    // to unrelated .view-tab elements on the page).
    document.querySelectorAll('.view-tabs .view-tab').forEach(tab => {
        tab.addEventListener('click', () => switchView(tab.dataset.view));
    });

    // Search input (debounced)
    const searchInput = document.getElementById('search-input');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => handleSearch(e.target.value), 300);
        });
    }

    // Show/Hide agency details toggle (CSP-safe; replaces inline onclick)
    const dataDisplayToggle = document.getElementById('data-display-toggle');
    if (dataDisplayToggle) {
        dataDisplayToggle.addEventListener('click', toggleDataDisplay);
        dataDisplayToggle.addEventListener('mouseover', function() {
            this.style.background = '#e5e7eb';
        });
        dataDisplayToggle.addEventListener('mouseout', function() {
            this.style.background = '#f3f4f6';
        });
    }

    // CSP-safe delegation for dynamically-rendered category headers and sort
    // headers. The static-HTML sweep missed these because the onclick attrs
    // are injected via innerHTML in renderByCategory(), renderBySeverity(),
    // and renderTable(). See [internal note, not in this copy] F2.
    document.addEventListener('click', function(e) {
        const el = e.target.closest('[data-action]');
        if (!el) return;
        const action = el.dataset.action;
        if (action === 'toggleCategory') {
            toggleCategory(el.dataset.targetId);
        } else if (action === 'sortTable') {
            sortTable(el.dataset.column);
        } else {
            console.warn(`[federal-app] data-action="${action}" has no matching handler`);
        }
    });
}

/**
 * Utility: Escape HTML to prevent XSS
 */
function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

/**
 * Utility: Sanitize ID
 */
function sanitizeId(text) {
    return text.toLowerCase().replace(/[^a-z0-9]/g, '-');
}

/**
 * Show error message
 */
function showError(message) {
    const main = document.getElementById('main-content');
    if (main) {
        main.innerHTML = `
            <div class="bg-red-900 bg-opacity-20 border-2 border-red-500 rounded-lg p-6 text-center">
                <p class="text-red-400 font-semibold">${escapeHtml(message)}</p>
            </div>
        `;
    }
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
