/**
 * Working FORM Provenance System
 *
 * Implements functional fact-tracking with working UI components.
 * Replaces the broken badge system with a functional one.
 */

class WorkingProvenanceSystem {
    constructor() {
        this.facts = new Map();
        this.sources = new Map();
        this.pageFactMappings = new Map();

        // Initialize with real FORM sources
        this.initializeKnownSources();
        this.initializeKnownFacts();
    }

    /**
     * Register all real FORM data sources
     */
    initializeKnownSources() {
        // Tier A - Official APIs
        this.registerSource('usaspending_api', {
            name: 'USASpending.gov API',
            url: 'https://api.usaspending.gov/docs/',
            type: 'official_api',
            authority: 'U.S. Department of Treasury',
            description: 'Federal contract, grant, and spending data',
            confidence: 'VERIFIED'
        });

        this.registerSource('fedscope_opm', {
            name: 'OPM FedScope Employment Database',
            url: 'https://www.fedscope.opm.gov/',
            type: 'official_api',
            authority: 'Office of Personnel Management',
            description: 'Federal civilian employment statistics',
            confidence: 'VERIFIED'
        });

        this.registerSource('va_sail', {
            name: 'VA SAIL Quality Scores',
            url: 'https://data.va.gov/stories/s/SAIL/gx8a-iyem/',
            type: 'official_api',
            authority: 'Department of Veterans Affairs',
            description: 'VA hospital strategic analytics for improvement',
            confidence: 'VERIFIED'
        });

        this.registerSource('cfpb_api', {
            name: 'CFPB Consumer Complaint Database',
            url: 'https://www.consumerfinance.gov/data-research/consumer-complaints/',
            type: 'official_api',
            authority: 'Consumer Financial Protection Bureau',
            description: 'Consumer financial services complaints and resolutions',
            confidence: 'VERIFIED'
        });

        this.registerSource('fema_api', {
            name: 'FEMA Disaster Database',
            url: 'https://www.fema.gov/about/openfema/data-sets',
            type: 'official_api',
            authority: 'Federal Emergency Management Agency',
            description: 'Disaster declarations and emergency response data',
            confidence: 'VERIFIED'
        });

        this.registerSource('oig_oversight', {
            name: 'Oversight.gov Inspector General Reports',
            url: 'https://oversight.gov/',
            type: 'government_database',
            authority: 'Council of Inspectors General on Integrity and Efficiency',
            description: 'Inspector general reports across federal agencies',
            confidence: 'VERIFIED'
        });

        this.registerSource('opm_plum', {
            name: 'OPM PLUM Data (Executive & Schedule C System)',
            url: 'https://www.opm.gov/about-us/open-government/plum-reporting/plum-data/',
            type: 'official_api',
            authority: 'Office of Personnel Management',
            description: 'Policy and supporting positions (the Plum Book) by agency, organization and title',
            confidence: 'VERIFIED'
        });
    }

    /**
     * Register facts for all current FORM data claims
     */
    initializeKnownFacts() {
        // Federal workforce facts
        this.registerFact('federal_workforce_total', {
            claim: 'Workforce across the 24 CFO Act agencies and select independent agencies: 1,996,418 employees (October 2026)',
            asOf: 'October 2026',
            source: 'fedscope_opm',
            dataFile: 'data/federal_workforce.json',
            derivation: 'Sum of agency workforce counts from OPM FedScope data',
            confidence: 'VERIFIED'
        });

        this.registerFact('workforce_reduction', {
            claim: 'Workforce across the 24 CFO Act agencies and select independent agencies reduced by 278,496 positions (-12.2%)',
            source: 'fedscope_opm',
            dataFile: 'data/federal_workforce.json',
            derivation: 'Jan 2025 baseline (2,274,914) vs October 2026 (1,996,418), OPM FedScope',
            confidence: 'VERIFIED'
        });

        this.registerFact('agencies_tracked', {
            claim: 'Tracking the 24 CFO Act agencies and 6 select independent agencies for workforce changes',
            source: 'fedscope_opm',
            dataFile: 'data/federal_workforce.json',
            derivation: 'Count of agencies with complete OPM data',
            confidence: 'VERIFIED'
        });

        // Plum Book charts on federal-analysis (B3, 2026-10-04). They used to
        // borrow agencies_tracked, a FedScope workforce claim about a different
        // agency set.
        this.registerFact('plum_agencies_tracked', {
            claim: 'Political appointment positions for the 24 CFO Act agencies (31 U.S.C. 901(b))',
            asOf: 'September 29, 2026',
            source: 'opm_plum',
            dataFile: 'data/plum_book_current.json',
            derivation: 'Unique (agency, organization, title) positions in the OPM ESCS PLUM export, as retrieved 2026-09-29; agency set from data/cfo_act_agencies.json',
            confidence: 'VERIFIED'
        });

    }

    /**
     * Register a data source
     */
    registerSource(sourceId, config) {
        this.sources.set(sourceId, {
            sourceId,
            ...config,
            registeredAt: new Date().toISOString()
        });
    }

    /**
     * Register a factual claim
     */
    registerFact(factId, config) {
        this.facts.set(factId, {
            factId,
            ...config,
            registeredAt: new Date().toISOString()
        });
    }

    /**
     * Create a working provenance badge
     */
    createWorkingBadge(containerId, factId) {
        let container = document.getElementById(containerId);
        // Callers pass chart canvas ids, and a browser never draws a
        // canvas's children, so the badge goes on the canvas's parent.
        if (container && container.tagName === 'CANVAS') container = container.parentElement;
        const fact = this.facts.get(factId);

        if (!container || !fact) {
            console.warn(`Cannot create badge: container=${containerId}, factId=${factId}`);
            return null;
        }

        // Create badge element
        const badge = document.createElement('div');
        badge.className = 'working-provenance-badge';
        badge.setAttribute('data-fact-id', factId);

        // Badge content
        const source = this.sources.get(fact.source);
        const confidenceColor = this.getConfidenceColor(fact.confidence);

        badge.innerHTML = `
            <div class="badge-indicator" style="background-color: ${confidenceColor}">
                ${this.getConfidenceIcon(fact.confidence)}
            </div>
        `;

        // Position badge
        badge.style.position = 'absolute';
        badge.style.top = '8px';
        badge.style.right = '8px';
        badge.style.zIndex = '1000';
        badge.style.cursor = 'pointer';
        badge.style.width = '20px';
        badge.style.height = '20px';

        // Make container relative if needed
        if (getComputedStyle(container).position === 'static') {
            container.style.position = 'relative';
        }

        // Add click handler
        badge.addEventListener('click', (e) => {
            e.stopPropagation();
            this.showProvenanceModal(factId);
        });

        // Add to container
        container.appendChild(badge);
        console.log(`✓ Added working badge to ${containerId} for fact ${factId}`);

        return badge;
    }

    /**
     * Show provenance modal with source details
     */
    showProvenanceModal(factId) {
        const fact = this.facts.get(factId);
        const source = fact ? this.sources.get(fact.source) : null;

        if (!fact || !source) {
            console.warn(`Cannot show modal for fact ${factId}`);
            return;
        }

        // Create modal
        const modal = document.createElement('div');
        modal.className = 'provenance-modal-overlay';
        modal.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(0,0,0,0.5); z-index: 10000;
            display: flex; align-items: center; justify-content: center;
        `;

        const modalContent = document.createElement('div');
        modalContent.className = 'provenance-modal-content';
        modalContent.style.cssText = `
            background: white; max-width: 600px; width: 90%;
            border-radius: 8px; padding: 24px; max-height: 80vh; overflow-y: auto;
        `;

        modalContent.innerHTML = `
            <div class="modal-header" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
                <h3 style="margin: 0; font-size: 18px; font-weight: 600;">Source Information</h3>
                <button class="close-modal" style="background: none; border: none; font-size: 24px; cursor: pointer; padding: 0; width: 30px; height: 30px;">&times;</button>
            </div>

            <div class="fact-claim" style="margin-bottom: 16px; padding: 16px; background: #f8fafc; border-radius: 6px; border-left: 4px solid ${this.getConfidenceColor(fact.confidence)};">
                <strong>Claim:</strong> ${fact.claim}
            </div>

            <div class="confidence-section" style="margin-bottom: 16px;">
                <strong>Confidence:</strong>
                <span class="confidence-level" style="color: ${this.getConfidenceColor(fact.confidence)}; font-weight: 600;">
                    ${this.getConfidenceIcon(fact.confidence)} ${fact.confidence}
                </span>
            </div>

            <div class="source-section" style="margin-bottom: 16px;">
                <h4 style="margin: 0 0 8px 0; font-size: 14px; font-weight: 600;">Primary Source:</h4>
                <div class="source-item" style="padding: 12px; background: #f1f5f9; border-radius: 6px;">
                    <div style="font-weight: 600; margin-bottom: 4px;">
                        ${source.name}
                        ${source.url ? `<a href="${source.url}" target="_blank" style="margin-left: 8px; text-decoration: none;">↗</a>` : ''}
                    </div>
                    <div style="font-size: 13px; color: #64748b;">
                        Authority: ${source.authority}<br>
                        ${source.description}${fact.asOf ? `<br>
                        Data as of: ${fact.asOf}` : ''}
                    </div>
                </div>
            </div>

            ${fact.dataFile ? `
            <div class="data-file-section" style="margin-bottom: 16px;">
                <h4 style="margin: 0 0 8px 0; font-size: 14px; font-weight: 600;">Data File:</h4>
                <code style="background: #f1f5f9; padding: 4px 8px; border-radius: 4px; font-size: 13px;">${fact.dataFile}</code>
            </div>
            ` : ''}

            ${fact.derivation ? `
            <div class="derivation-section">
                <h4 style="margin: 0 0 8px 0; font-size: 14px; font-weight: 600;">How This Fact Was Derived:</h4>
                <div style="padding: 12px; background: #f8fafc; border-radius: 6px; font-size: 13px;">
                    ${fact.derivation}
                </div>
            </div>
            ` : ''}
        `;

        modal.appendChild(modalContent);

        // Close handlers
        modal.addEventListener('click', (e) => {
            if (e.target === modal) modal.remove();
        });
        modalContent.querySelector('.close-modal').addEventListener('click', () => modal.remove());

        // Add to page
        document.body.appendChild(modal);
    }

    /**
     * Generate references section for a page
     */
    generateReferencesSection(containerId, factIds) {
        const container = document.getElementById(containerId);
        if (!container) {
            console.warn(`References container not found: ${containerId}`);
            return;
        }

        const uniqueSources = new Set();
        factIds.forEach(factId => {
            const fact = this.facts.get(factId);
            if (fact && fact.source) {
                uniqueSources.add(fact.source);
            }
        });

        const sourcesList = Array.from(uniqueSources).map(sourceId => this.sources.get(sourceId)).filter(Boolean);

        if (sourcesList.length === 0) {
            container.innerHTML = '<p>No references available.</p>';
            return;
        }

        let html = `
            <div class="references-section" style="padding: 24px; background: #f8fafc; border-radius: 8px; margin-top: 32px;">
                <h3 style="margin: 0 0 16px 0; font-size: 18px; font-weight: 600; color: #1e293b;">Sources and Methods</h3>
                <div class="sources-list">
        `;

        sourcesList.forEach((source, index) => {
            html += `
                <div class="source-reference" style="margin-bottom: 16px; padding: 16px; background: white; border-radius: 6px; border-left: 4px solid ${this.getConfidenceColor(source.confidence)};">
                    <div style="font-weight: 600; margin-bottom: 4px;">
                        ${index + 1}. ${source.name}
                        ${source.url ? `<a href="${source.url}" target="_blank" style="margin-left: 8px; color: #3b82f6; text-decoration: none;">↗</a>` : ''}
                    </div>
                    <div style="font-size: 13px; color: #64748b; margin-bottom: 4px;">
                        ${source.authority} • ${source.type.replace('_', ' ')}
                    </div>
                    <div style="font-size: 13px; color: #374151;">
                        ${source.description}
                    </div>
                </div>
            `;
        });

        html += `
                </div>
                <div class="methodology-note" style="margin-top: 16px; padding: 12px; background: #e0f2fe; border-radius: 6px; font-size: 13px; color: #0c4a6e;">
                    <strong>Methodology:</strong> All data claims are traced to official government sources.
                    Confidence levels: VERIFIED (direct from official APIs), DERIVED (calculated from verified sources),
                    RELIABLE (government reports/analysis).
                </div>
            </div>
        `;

        container.innerHTML = html;
        console.log(`✓ Generated references section with ${sourcesList.length} sources`);
    }

    /**
     * Setup badges for a page
     */
    setupPageProvenance(pageName, chartMappings) {
        console.log(`Setting up provenance for ${pageName} page...`);

        // Add badges to charts
        chartMappings.forEach(mapping => {
            if (document.getElementById(mapping.containerId)) {
                this.createWorkingBadge(mapping.containerId, mapping.factId);
            }
        });

        // Generate references
        const allFactIds = chartMappings.map(m => m.factId);
        const referencesContainer = 'page-references-section';

        if (document.getElementById(referencesContainer)) {
            this.generateReferencesSection(referencesContainer, allFactIds);
        }
    }

    getConfidenceColor(confidence) {
        switch(confidence) {
            case 'VERIFIED': return '#22c55e';
            case 'DERIVED': return '#f59e0b';
            case 'RELIABLE': return '#3b82f6';
            default: return '#ef4444';
        }
    }

    getConfidenceIcon(confidence) {
        switch(confidence) {
            case 'VERIFIED': return '✓';
            case 'DERIVED': return '∑';
            case 'RELIABLE': return '≈';
            default: return '?';
        }
    }
}

// Global instance
window.WorkingProvenance = new WorkingProvenanceSystem();

// Auto-setup when DOM loads
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        console.log('Working Provenance System ready');
    });
} else {
    console.log('Working Provenance System ready');
}