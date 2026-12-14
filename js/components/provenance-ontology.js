/**
 * FORM Provenance Ontology System
 *
 * Computational ontology where every factual claim traces to verified sources.
 * Two-layer approach:
 * 1. Widget drill-down badges (non-intrusive, traceable)
 * 2. References section (source-focused bibliography)
 */

class ProvenanceOntology {
    constructor() {
        this.factDatabase = new Map(); // factId -> FactRecord
        this.sourceDatabase = new Map(); // sourceId -> SourceRecord
        this.derivationChains = new Map(); // factId -> derivation chain
        this.confidence = {
            VERIFIED: 'verified',     // Official source, <30 days old, accessible
            RELIABLE: 'reliable',     // Secondary source, 30-90 days old, or derived
            QUESTIONABLE: 'questionable' // Unverified, >90 days old, or broken source
        };
    }

    /**
     * Register a factual claim with full provenance
     */
    registerFact(factId, config) {
        const {
            claim,           // The actual factual assertion
            sources,         // Array of source IDs supporting this fact
            derivation,      // How this fact was computed/derived
            confidence,      // VERIFIED | RELIABLE | QUESTIONABLE
            lastVerified,    // ISO date when source was last checked
            calculation,     // Formula/method if derived from other facts
            inputs          // Array of input fact IDs if derived
        } = config;

        // Validate required fields
        if (!claim || !sources || sources.length === 0) {
            throw new Error(`Invalid fact registration for ${factId}: claim and sources required`);
        }

        const factRecord = {
            factId,
            claim,
            sources,
            derivation: derivation || 'direct_observation',
            confidence: confidence || this.confidence.QUESTIONABLE, // Conservative default: require explicit confidence assignment
            lastVerified: lastVerified || new Date().toISOString(),
            calculation,
            inputs: inputs || [],
            registeredAt: new Date().toISOString()
        };

        this.factDatabase.set(factId, factRecord);

        // Build derivation chain for traceability
        if (inputs && inputs.length > 0) {
            this.buildDerivationChain(factId, inputs);
        }

        return factRecord;
    }

    /**
     * Register a source with metadata
     */
    registerSource(sourceId, config) {
        const {
            name,           // Display name (e.g., "USASpending.gov API")
            url,            // Canonical URL
            type,           // official_api | government_document | expert_analysis
            authority,      // Issuing organization
            description,    // What this source provides
            reliability,    // Source reliability assessment
            accessDate,     // When last accessed
            coverage       // What data/timeframe this covers
        } = config;

        const sourceRecord = {
            sourceId,
            name,
            url,
            type: type || 'government_document',
            authority,
            description,
            reliability: reliability || 'high',
            accessDate: accessDate || new Date().toISOString(),
            coverage,
            registeredAt: new Date().toISOString()
        };

        this.sourceDatabase.set(sourceId, sourceRecord);
        return sourceRecord;
    }

    /**
     * Get complete provenance trail for a fact
     */
    getProvenanceTrail(factId) {
        const fact = this.factDatabase.get(factId);
        if (!fact) {
            throw new Error(`Fact not found: ${factId}`);
        }

        // Get direct sources
        const sources = fact.sources.map(sourceId => this.sourceDatabase.get(sourceId))
            .filter(Boolean);

        // Get derivation chain if applicable
        const derivationChain = this.derivationChains.get(factId) || [];

        // Calculate overall confidence
        const overallConfidence = this.calculateOverallConfidence(fact, sources);

        return {
            fact,
            sources,
            derivationChain,
            overallConfidence,
            traceableToSource: sources.length > 0,
            lastVerificationDate: this.getLatestVerification([fact, ...sources])
        };
    }

    /**
     * Create drill-down provenance badge for widget
     */
    createProvenanceBadge(containerId, factId, options = {}) {
        let trail;
        try {
            trail = this.getProvenanceTrail(factId);
        } catch (error) {
            console.warn(`Cannot create badge for fact ${factId}: ${error.message}`);
            return null;
        }

        const container = document.getElementById(containerId);
        if (!container) {
            console.warn(`Container not found: ${containerId}`);
            return null;
        }

        const badge = document.createElement('div');
        badge.className = 'provenance-badge';
        badge.dataset.factId = factId;
        badge.innerHTML = this.renderBadgeContent(trail, options);

        // Add browser tooltip and click handler
        badge.title = `Source: ${trail.sources[0]?.name || 'Unknown'} (${trail.overallConfidence})`;

        badge.addEventListener('click', (e) => {
            e.stopPropagation();
            this.showProvenanceModal(factId, options);
        });

        // Position badge (non-intrusive corner placement) - simplified
        badge.style.position = 'absolute';
        badge.style.top = '6px';
        badge.style.right = '6px';
        badge.style.zIndex = '100';
        badge.style.pointerEvents = 'auto';

        // Make container relative if not already
        if (getComputedStyle(container).position === 'static') {
            container.style.position = 'relative';
        }

        container.appendChild(badge);
        return badge;
    }

    /**
     * Render badge content (confidence indicator + source count)
     */
    renderBadgeContent(trail, options) {
        const { overallConfidence, sources } = trail;
        const confidenceIcon = this.getConfidenceIcon(overallConfidence);
        const sourceCount = sources.length;

        if (options.minimal) {
            return `<span class="confidence-dot confidence-${overallConfidence}"></span>`;
        }

        // Enhanced footnote style with better visibility
        if (sourceCount === 1) {
            return `<span style="font-weight: 700;">ⁱ</span>`;
        } else {
            return `<span style="font-weight: 700;">${sourceCount}</span>`;
        }
    }

    /**
     * Show detailed provenance modal (drill-down)
     */
    showProvenanceModal(factId, options = {}) {
        const trail = this.getProvenanceTrail(factId);
        const modal = this.createModal();
        modal.innerHTML = this.renderProvenanceDetail(trail, options);

        document.body.appendChild(modal);
        modal.style.display = 'block';

        // Close handler
        modal.addEventListener('click', (e) => {
            if (e.target === modal || e.target.classList.contains('close-modal')) {
                modal.remove();
            }
        });
    }

    /**
     * Render detailed provenance information
     */
    renderProvenanceDetail(trail, options) {
        const { fact, sources, derivationChain, overallConfidence } = trail;

        let html = `
            <div class="provenance-modal-content">
                <div class="provenance-header">
                    <h3>Source Information</h3>
                    <button class="close-modal">&times;</button>
                </div>

                <div class="fact-claim">
                    <strong>Claim:</strong> ${fact.claim}
                </div>

                <div class="confidence-section">
                    <strong>Confidence:</strong>
                    <span class="confidence-level ${overallConfidence}">
                        ${this.getConfidenceIcon(overallConfidence)} ${overallConfidence.toUpperCase()}
                    </span>
                </div>
        `;

        // Primary sources
        if (sources.length > 0) {
            html += `<div class="sources-section">
                <h4>Primary Sources:</h4>
                <ul class="source-list">`;

            sources.forEach(source => {
                html += `
                    <li class="source-item">
                        <strong>${source.name}</strong>
                        ${source.url ? `<a href="${source.url}" target="_blank" class="source-link">↗</a>` : ''}
                        <div class="source-meta">
                            ${source.authority ? `Authority: ${source.authority}<br>` : ''}
                            ${source.coverage ? `Coverage: ${source.coverage}<br>` : ''}
                            Last accessed: ${new Date(source.accessDate).toLocaleDateString()}
                        </div>
                    </li>
                `;
            });

            html += `</ul></div>`;
        }

        // Derivation information
        if (fact.calculation || derivationChain.length > 0) {
            html += `<div class="derivation-section">
                <h4>How This Fact Was Derived:</h4>`;

            if (fact.calculation) {
                html += `<div class="calculation">${fact.calculation}</div>`;
            }

            if (derivationChain.length > 0) {
                html += `<div class="derivation-chain">
                    <strong>Based on:</strong>
                    <ul>`;

                derivationChain.forEach(inputFactId => {
                    const inputFact = this.factDatabase.get(inputFactId);
                    if (inputFact) {
                        html += `<li>${inputFact.claim}</li>`;
                    }
                });

                html += `</ul></div>`;
            }

            html += `</div>`;
        }

        html += `</div>`;
        return html;
    }

    /**
     * Generate References section for page
     */
    generateReferencesSection(factIds, options = {}) {
        const allSources = new Set();
        const allFacts = new Map();

        // Collect all sources and facts
        factIds.forEach(factId => {
            const fact = this.factDatabase.get(factId);
            if (fact) {
                allFacts.set(factId, fact);
                fact.sources.forEach(sourceId => allSources.add(sourceId));
            }
        });

        const sourceRecords = Array.from(allSources)
            .map(sourceId => this.sourceDatabase.get(sourceId))
            .filter(Boolean)
            .sort((a, b) => a.name.localeCompare(b.name));

        return this.renderReferencesSection(sourceRecords, allFacts, options);
    }

    /**
     * Render references as bibliography or narrative
     */
    renderReferencesSection(sources, facts, options) {
        const { style = 'bibliography', title = 'Sources' } = options;

        if (style === 'narrative') {
            return this.renderNarrativeReferences(sources, facts);
        } else {
            return this.renderBibliographyReferences(sources, facts, title);
        }
    }

    /**
     * Render bibliography-style references
     */
    renderBibliographyReferences(sources, facts, title) {
        let html = `
            <div class="references-section">
                <h3>${title}</h3>
                <div class="references-list">
        `;

        sources.forEach((source, index) => {
            html += `
                <div class="reference-item" data-source-id="${source.sourceId}">
                    <span class="reference-number">[${index + 1}]</span>
                    <div class="reference-content">
                        <strong>${source.name}</strong>
                        ${source.authority ? `, ${source.authority}` : ''}
                        ${source.url ? `. <a href="${source.url}" target="_blank">${source.url}</a>` : ''}
                        ${source.coverage ? `. Coverage: ${source.coverage}` : ''}
                        . Accessed ${new Date(source.accessDate).toLocaleDateString()}.
                    </div>
                </div>
            `;
        });

        html += `</div></div>`;
        return html;
    }

    /**
     * Render narrative-style references
     */
    renderNarrativeReferences(sources, facts) {
        const categories = this.categorizeSources(sources);
        let html = `<div class="references-section narrative">
            <h3>How This Data Was Gathered</h3>`;

        Object.entries(categories).forEach(([category, categoryources]) => {
            html += `<p><strong>${this.getCategoryDescription(category)}:</strong> `;
            const descriptions = categoryources.map(source =>
                `${source.name}${source.coverage ? ` (${source.coverage})` : ''}`
            );
            html += descriptions.join(', ') + '.</p>';
        });

        html += `</div>`;
        return html;
    }

    // Helper methods
    buildDerivationChain(factId, inputs) {
        this.derivationChains.set(factId, inputs);
    }

    calculateOverallConfidence(fact, sources) {
        if (sources.some(s => s.reliability === 'low')) return this.confidence.QUESTIONABLE;
        if (sources.every(s => s.type === 'official_api')) return this.confidence.VERIFIED;
        return this.confidence.RELIABLE;
    }

    getLatestVerification(records) {
        return records
            .map(r => new Date(r.accessDate || r.lastVerified || r.registeredAt))
            .sort((a, b) => b - a)[0];
    }

    getConfidenceIcon(confidence) {
        const icons = {
            verified: '✓',
            reliable: '◐',
            questionable: '?'
        };
        return icons[confidence] || '?';
    }

    createModal() {
        const modal = document.createElement('div');
        modal.className = 'provenance-modal';
        return modal;
    }

    categorizeSources(sources) {
        const categories = {};
        sources.forEach(source => {
            const category = source.type || 'other';
            if (!categories[category]) categories[category] = [];
            categories[category].push(source);
        });
        return categories;
    }

    getCategoryDescription(category) {
        const descriptions = {
            official_api: 'Government APIs',
            government_document: 'Official Documents',
            expert_analysis: 'Expert Analysis',
            other: 'Additional Sources'
        };
        return descriptions[category] || 'Other Sources';
    }

    // Tooltip methods removed - using simple title attribute instead
}

// Global instance
window.ProvenanceOntology = window.ProvenanceOntology || new ProvenanceOntology();