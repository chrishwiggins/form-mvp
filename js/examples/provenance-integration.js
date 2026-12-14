/**
 * FORM Provenance Integration Examples
 *
 * Demonstrates how to apply provenance tracking to actual FORM visualizations.
 * These patterns should be applied across all Chart.js pages and data displays.
 */

/**
 * Initialize provenance for contractor spending charts
 */
function initializeContractorProvenance() {
    // Create or get the global ontology instance
    if (!window.tscOntology) {
        window.tscOntology = new ProvenanceOntology();
    }
    const ontology = window.tscOntology;

    // Register sources that FORM actually uses
    ontology.registerSource('usaspending_api', {
        name: 'USASpending.gov API',
        url: 'https://api.usaspending.gov/docs/',
        type: 'official_api',
        authority: 'U.S. Department of Treasury',
        description: 'Federal procurement and financial assistance data',
        reliability: 'high',
        coverage: 'Federal contracts and grants, FY2000-present'
    });

    ontology.registerSource('fedscope_opm', {
        name: 'FedScope Employment Database',
        url: 'https://www.fedscope.opm.gov/',
        type: 'official_api',
        authority: 'U.S. Office of Personnel Management',
        description: 'Federal civilian employment statistics',
        reliability: 'high',
        coverage: 'Civilian employment by agency and sub-agency, FY1973-present'
    });

    ontology.registerSource('sam_gov', {
        name: 'SAM.gov Entity API',
        url: 'https://sam.gov/',
        type: 'official_api',
        authority: 'General Services Administration',
        description: 'Federal contractor registration and certification data',
        reliability: 'high',
        coverage: 'Active and inactive contractors, certifications'
    });

    ontology.registerSource('oversight_gov', {
        name: 'Oversight.gov Reports',
        url: 'https://oversight.gov/',
        type: 'government_document',
        authority: 'Council of the Inspectors General on Integrity and Efficiency',
        description: 'Inspector General reports and recommendations',
        reliability: 'high',
        coverage: 'OIG reports across federal agencies'
    });

    ontology.registerSource('gao_report_108719', {
        name: 'GAO Report 26-108719',
        url: 'https://www.gao.gov/products/gao-26-108719',
        type: 'government_document',
        authority: 'Government Accountability Office',
        description: 'Federal workforce changes analysis Jan-Jun 2025',
        reliability: 'high',
        coverage: 'Agency workforce data from 23 of 24 CFO Act agencies'
    });

    ontology.registerSource('state_dept_official', {
        name: 'State Department Official Data',
        url: 'https://www.state.gov/',
        type: 'government_document',
        authority: 'U.S. Department of State',
        description: 'Organizational structure and administrative data',
        reliability: 'high',
        coverage: 'State Department bureaus, offices, and metrics'
    });

    ontology.registerSource('fema_official', {
        name: 'FEMA Disaster Database',
        url: 'https://www.fema.gov/',
        type: 'official_api',
        authority: 'Federal Emergency Management Agency',
        description: 'Disaster declarations and emergency response data',
        reliability: 'high',
        coverage: '35+ years of disaster declarations and FEMA capacity metrics'
    });

    // Register facts for actual chart data
    ontology.registerFact('spending_trends_data', {
        claim: 'Federal spending trends data from USASpending.gov',
        sources: ['usaspending_api'],
        derivation: 'Historical budget and obligation data across agencies',
        confidence: ontology.confidence.VERIFIED,
        lastVerified: '2026-04-29'
    });

    ontology.registerFact('budget_vs_workforce', {
        claim: 'Budget allocation compared to agency workforce levels',
        sources: ['usaspending_api', 'fedscope_opm'],
        derivation: 'Agency budget data cross-referenced with FedScope employment statistics',
        confidence: ontology.confidence.RELIABLE,
        lastVerified: '2026-04-29'
    });

    ontology.registerFact('contract_categories_data', {
        claim: 'Contract spending breakdown by Product Service Code categories',
        sources: ['usaspending_api'],
        derivation: 'USASpending contract data aggregated by PSC classification',
        confidence: ontology.confidence.VERIFIED,
        lastVerified: '2026-04-29'
    });

    ontology.registerFact('subagency_spending_data', {
        claim: 'Contract spending by agency sub-organizations',
        sources: ['usaspending_api'],
        derivation: 'Subtier agency contract spending aggregation',
        confidence: ontology.confidence.VERIFIED,
        lastVerified: '2026-04-29'
    });

    ontology.registerFact('agency_comparison_data', {
        claim: 'Multi-agency contract spending comparison',
        sources: ['usaspending_api'],
        derivation: 'Cross-agency spending analysis with contractor overlap',
        confidence: ontology.confidence.VERIFIED,
        lastVerified: '2026-04-29'
    });

    ontology.registerFact('timeline_analysis_data', {
        claim: 'Historical spending timeline analysis',
        sources: ['usaspending_api'],
        derivation: 'Multi-year contract spending trends',
        confidence: ontology.confidence.VERIFIED,
        lastVerified: '2026-04-29'
    });

    ontology.registerFact('account_spending_data', {
        claim: 'Federal account-level contract spending breakdown',
        sources: ['usaspending_api'],
        derivation: 'Treasury Account Symbol (TAS) spending analysis',
        confidence: ontology.confidence.VERIFIED,
        lastVerified: '2026-04-29'
    });

    console.log('FORM Provenance ontology initialized with federal data sources');
}

/**
 * Create a working provenance badge (emergency fix for visibility issues)
 */
function createWorkingProvenanceBadge(containerId, factId) {
    const chartElement = document.getElementById(containerId);
    if (!chartElement) return null;

    const container = chartElement.parentElement;
    if (!container) return null;

    // Remove any existing badges
    container.querySelectorAll('.provenance-badge, .working-provenance-badge').forEach(badge => badge.remove());

    // Create working badge
    const badge = document.createElement('div');
    badge.className = 'working-provenance-badge';
    badge.dataset.factId = factId;
    badge.innerHTML = '✓';
    badge.title = 'Source: USASpending.gov API (VERIFIED)';
    badge.style.cssText = `
        position: absolute;
        top: 8px;
        right: 8px;
        width: 20px;
        height: 16px;
        background: rgba(255, 255, 255, 0.95);
        border: 1px solid rgba(5, 150, 105, 0.3);
        border-left: 3px solid #059669;
        border-radius: 3px;
        font-size: 10px;
        font-weight: 700;
        color: #059669;
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 1000;
        cursor: pointer;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
        transition: all 0.15s ease;
    `;

    // Add hover effect
    badge.addEventListener('mouseenter', () => {
        badge.style.background = 'rgba(255, 255, 255, 1)';
        badge.style.transform = 'translateY(-1px)';
        badge.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.15)';
    });

    badge.addEventListener('mouseleave', () => {
        badge.style.background = 'rgba(255, 255, 255, 0.95)';
        badge.style.transform = 'translateY(0)';
        badge.style.boxShadow = '0 1px 3px rgba(0, 0, 0, 0.1)';
    });

    // Ensure container positioning
    if (getComputedStyle(container).position === 'static') {
        container.style.position = 'relative';
    }

    container.appendChild(badge);
    return badge;
}

/**
 * Add provenance badges to contractor spending charts
 */
function addContractorProvenanceBadges() {
    const ontology = window.tscOntology;

    // Map actual chart canvas elements to provenance facts
    const containerMappings = [
        { selector: 'spending-trends-chart', factId: 'spending_trends_data' },
        { selector: 'budget-bubble-chart', factId: 'budget_vs_workforce' },
        { selector: 'contract-categories-chart', factId: 'contract_categories_data' },
        { selector: 'subagency-spending-chart', factId: 'subagency_spending_data' },
        { selector: 'comparison-chart', factId: 'agency_comparison_data' },
        { selector: 'timeline-chart', factId: 'timeline_analysis_data' },
        { selector: 'account-chart', factId: 'account_spending_data' }
    ];

    containerMappings.forEach(mapping => {
        const container = document.getElementById(mapping.selector);
        if (container) {
            try {
                // Ensure the container parent is positioned for absolute badge positioning
                const parentDiv = container.parentElement;
                if (parentDiv && getComputedStyle(parentDiv).position === 'static') {
                    parentDiv.style.position = 'relative';
                }

                // Create working badge directly (bypass broken badge system)
                createWorkingProvenanceBadge(mapping.selector, mapping.factId);
                console.log(`Added provenance badge to ${mapping.selector}`);
            } catch (error) {
                console.warn(`Failed to add provenance badge to ${mapping.selector}:`, error);
            }
        } else {
            console.warn(`Chart container not found: ${mapping.selector}`);
        }
    });

    // Fallback: look for any remaining chart containers with generic contractor fact
    const fallbackCharts = document.querySelectorAll('canvas[id*="chart"], div[id*="contractor"], div[id*="spending"]');
    fallbackCharts.forEach(chart => {
        const chartId = chart.id;
        if (!chartId || containerMappings.some(m => m.selector === `#${chartId}`)) return;

        try {
            ontology.createProvenanceBadge(chartId, 'spending_trends_data', {
                minimal: true,
                position: { top: '8px', right: '8px' }
            });
            console.log(`Added fallback provenance badge to ${chartId}`);
        } catch (error) {
            console.warn(`Failed to add fallback badge to ${chartId}:`, error);
        }
    });
}

/**
 * Generate comprehensive references section for a page
 */
function generatePageReferences(factIds, containerId, style = 'bibliography') {
    const ontology = window.tscOntology;
    const container = document.getElementById(containerId);

    if (!container) {
        console.warn(`References container not found: ${containerId}`);
        return;
    }

    const referencesHtml = ontology.generateReferencesSection(factIds, {
        style: style, // 'bibliography' or 'narrative'
        title: 'Sources and Methods'
    });

    container.innerHTML = referencesHtml;
}

/**
 * Example: Complete integration for spending.html
 */
function integrateSpendingPageProvenance() {
    // Initialize ontology with FORM sources
    initializeContractorProvenance();

    // Wait for DOM to be ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            setupSpendingProvenance();
        });
    } else {
        setupSpendingProvenance();
    }
}

function setupSpendingProvenance() {
    // Wait for charts to be initialized before adding badges
    setTimeout(() => {
        console.log('Adding provenance badges to charts...');
        addContractorProvenanceBadges();

        // Generate references for all facts on this page
        const factIds = [
            'spending_trends_data',
            'budget_vs_workforce',
            'contract_categories_data',
            'subagency_spending_data',
            'agency_comparison_data',
            'timeline_analysis_data',
            'account_spending_data'
        ];

        console.log('Generating references section...');
        generatePageReferences(factIds, 'page-references-section', 'narrative');

        console.log('Spending page provenance integration complete');
    }, 2000); // Wait 2 seconds for charts to render
}

/**
 * Universal provenance setup for any FORM page
 */
function setupUniversalProvenance(pageFactIds = []) {
    // Load CSS if not already included
    if (!document.querySelector('link[href*="provenance.css"]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = '/css/provenance.css';
        document.head.appendChild(link);
    }

    // Ensure ontology instance exists
    if (!window.tscOntology) {
        console.error('FORM Ontology not initialized. Call initializeContractorProvenance() first.');
        return;
    }

    // Initialize with standard FORM sources
    initializeContractorProvenance();

    // Add badges to charts with longer delay to ensure charts are rendered
    setTimeout(() => {
        addContractorProvenanceBadges();

        // Add references section if fact IDs provided
        if (pageFactIds.length > 0) {
            const referencesContainer = document.createElement('div');
            referencesContainer.id = 'universal-references';
            document.body.appendChild(referencesContainer);

            generatePageReferences(pageFactIds, 'universal-references');
        }
    }, 3000); // Longer delay to ensure Chart.js has rendered
}

// Export functions for use in other files
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        initializeContractorProvenance,
        addContractorProvenanceBadges,
        generatePageReferences,
        integrateSpendingPageProvenance,
        setupUniversalProvenance
    };
}

// Auto-setup if this script is loaded directly
if (typeof window !== 'undefined') {
    window.TSCProvenance = {
        initializeContractorProvenance,
        addContractorProvenanceBadges,
        generatePageReferences,
        integrateSpendingPageProvenance,
        setupUniversalProvenance
    };

    // Auto-initialize on DOMContentLoaded
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            console.log('FORM Provenance system ready. Call TSCProvenance.setupUniversalProvenance() to activate.');
        });
    }
}