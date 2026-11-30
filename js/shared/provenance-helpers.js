/**
 * Global Provenance Helpers for FORM
 * Standardized badge creation for remaining Chart.js pages
 */

/**
 * Universal badge creation helper for any Chart.js visualization
 */
function createUniversalProvenance(canvasId, config = {}) {
    if (typeof ProvenanceBadge === 'undefined') {
        console.warn('ProvenanceBadge not available for ' + canvasId);
        return { success: false, error: 'ProvenanceBadge not available' };
    }

    // Validate required fields - source and derivation are mandatory for data integrity
    if (!config.source || !config.derivation) {
        const error = 'source and derivation are required - provenance badges cannot use generic defaults';
        console.error('Provenance error for ' + canvasId + ':', error);
        return { success: false, error };
    }

    // Reject obviously placeholder values
    if (config.source === 'placeholder' || config.derivation === 'tbd' || config.source === 'TODO') {
        const error = 'placeholder source/derivation values not allowed - provide real provenance data';
        console.error('Provenance error for ' + canvasId + ':', error);
        return { success: false, error };
    }

    const canvas = document.getElementById(canvasId);
    if (!canvas) {
        console.warn('Canvas not found: ' + canvasId);
        return { success: false, error: 'Canvas not found' };
    }

    const container = canvas.closest('.chart-container') || canvas.parentElement;
    if (!container) {
        console.warn('Container not found for: ' + canvasId);
        return { success: false, error: 'Container not found' };
    }

    // Ensure container positioning
    if (getComputedStyle(container).position === 'static') {
        container.style.position = 'relative';
    }

    const defaults = {
        confidence: 'medium', // Conservative default
        lastUpdated: new Date().toISOString().split('T')[0], // Today's date
        methodology: '/sources.html'
    };

    const finalConfig = { ...defaults, ...config };

    try {
        const badge = new ProvenanceBadge(container, finalConfig);
        if (window.ProvenanceBadgeManager) {
            window.ProvenanceBadgeManager.register(canvasId + '-badge', badge);
        }
        console.log('Added provenance badge to:', canvasId);
        return { success: true, badgeId: canvasId + '-badge' };
    } catch (error) {
        console.error('Failed to create provenance badge for ' + canvasId + ':', error);
        return { success: false, error: error.message };
    }
}

/**
 * Batch badge creation for pages with multiple charts
 */
function addUniversalBadges(chartConfigs, delay = 500) {
    chartConfigs.forEach((config, index) => {
        setTimeout(() => {
            createUniversalProvenance(config.canvasId, config);
        }, delay + (index * 100));
    });
}

/**
 * Quick setup for single-chart pages
 */
function setupSingleChartProvenance(canvasId, source, derivation, sourceUrl = null) {
    return new Promise((resolve) => {
        setTimeout(() => {
            const result = createUniversalProvenance(canvasId, {
                source: source,
                sourceUrl: sourceUrl,
                derivation: derivation
            });
            resolve(result);
        }, 500);
    });
}

// Export for module compatibility
if (typeof window !== 'undefined') {
    window.createUniversalProvenance = createUniversalProvenance;
    window.addUniversalBadges = addUniversalBadges;
    window.setupSingleChartProvenance = setupSingleChartProvenance;
}

// Common configurations for TSC data sources
window.TSC_PROVENANCE_CONFIGS = {
    WORKFORCE: {
        source: 'GAO Report',
        sourceUrl: 'https://www.gao.gov/products/gao-26-108719',
        derivation: 'Federal workforce changes from GAO analysis',
        notes: 'Government Accountability Office workforce study'
    },
    PLUM_BOOK: {
        // Source string intentionally date-free: the OPM PLUM digital
        // directory is continuously updated, and the snapshot date should
        // be passed in at use sites by reading `as_of` from the data file
        // (e.g. data/plum_book_current.json). Hardcoding a date here was
        // the F3 finding in [internal note, not in this copy].
        source: 'OPM PLUM Data',
        sourceUrl: 'https://www.opm.gov/about-us/open-government/plum-reporting/plum-data/',
        derivation: 'Political appointment and career senior positions from the OPM PLUM digital directory (ESCS API)',
        notes: 'OPM publishes continuously-updated PLUM data per the PLUM Act of 2022; distinct from the quadrennial print Plum Book (most recent 2024 edition, Senate HSGAC). Consumers should pass the snapshot date from the loaded JSON file.'
    },
    STATE_DEPT: {
        source: 'State Dept Data',
        sourceUrl: 'https://www.state.gov/',
        derivation: 'Department of State organizational and budget analysis',
        notes: 'State Department administrative and financial data'
    }
};