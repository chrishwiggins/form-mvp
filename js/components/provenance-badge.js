/**
 * Provenance Badge System for FORM Data Journalism Platform
 *
 * Implements visualization badges with source attribution, confidence scoring,
 * and expandable provenance panels for transparency and fact-checking.
 *
 * Based on research findings from academic literature on data journalism
 * provenance and visualization transparency best practices.
 */

class ProvenanceBadge {
    constructor(container, config = {}) {
        this.container = container;
        this.config = {
            source: config.source || 'Unknown',
            sourceUrl: config.sourceUrl || null,
            confidence: config.confidence || 'medium', // high, medium, low
            // No date given stays null: never default to today, which made
            // every undated box claim its data was collected today.
            lastUpdated: config.lastUpdated || null,
            methodology: config.methodology || null,
            derivation: config.derivation || null,
            notes: config.notes || null,
            // Phase 1 enhancements: Authority tiers and temporal health
            sourceTier: config.sourceTier || 'C', // A, B, C, D
            collectedAt: config.collectedAt || null,
            // Set when the caller has the date a source was last reviewed, not
            // the date its data was collected. Changes the label and wording.
            reviewedAt: config.reviewedAt || null,
            fiscalYear: config.fiscalYear || null,
            temporalHealth: config.temporalHealth || null,
            conflicts: config.conflicts || [],
            authorityScore: config.authorityScore || null,
            ...config
        };

        this.badge = null;
        this.panel = null;
        this.isExpanded = false;

        this.init();
    }

    init() {
        // Ensure container has proper positioning
        if (getComputedStyle(this.container).position === 'static') {
            this.container.style.position = 'relative';
        }

        // Detect chart configuration for smart positioning
        this.detectChartLayout();

        this.createBadge();
        this.createPanel();
        this.attachEventListeners();
    }

    detectChartLayout() {
        // Add CSS classes based on chart configuration to enable smart positioning
        const canvas = this.container.querySelector('canvas');
        const chartTitle = this.container.querySelector('.chart-title, h2, h3');
        const legendElement = this.container.querySelector('.chart-legend, .legend');

        // Check for Chart.js legend by looking for common legend patterns
        const hasLegend = legendElement ||
            (canvas && canvas.getAttribute('aria-label')?.includes('legend')) ||
            this.container.innerHTML.includes('legend');

        // Detect chart size
        const containerWidth = this.container.offsetWidth;
        const containerHeight = this.container.offsetHeight;

        if (hasLegend) {
            this.container.classList.add('has-legend');
        }

        if (chartTitle) {
            this.container.classList.add('has-title');
        }

        if (containerWidth < 400) {
            this.container.classList.add('small');
        } else if (containerWidth > 800) {
            this.container.classList.add('large');
        }

        // Check for Y-axis labels by examining canvas context or DOM
        if (this.hasYAxisLabels()) {
            this.container.classList.add('has-y-axis-labels');
        }
    }

    hasYAxisLabels() {
        // Look for common Y-axis patterns
        const yAxisIndicators = this.container.querySelectorAll('.y-axis, [class*="axis"], [class*="tick"]');
        return yAxisIndicators.length > 0;
    }

    createBadge() {
        this.badge = document.createElement('div');
        const sourceType = this.config.sourceType || 'VERIFIED';
        const tier = this.config.sourceTier || 'C';
        const temporalHealth = this.calculateTemporalHealth();
        const authorityScore = this.calculateAuthorityScore();

        this.badge.className = `provenance-badge confidence-${this.config.confidence} source-${sourceType.toLowerCase()} tier-${tier.toLowerCase()} temporal-${temporalHealth}`;
        this.badge.setAttribute('tabindex', '0');
        this.badge.setAttribute('role', 'button');
        this.badge.setAttribute('aria-label', `Data source: ${this.config.source}. Authority: Tier ${tier}. Quality: ${sourceType}. Temporal health: ${temporalHealth}. Click for details.`);

        const confidenceDots = this.createConfidenceDots();
        const sourceTypeIcon = this.createSourceTypeIcon();
        const authorityIndicator = this.createAuthorityIndicator(tier, authorityScore);

        this.badge.innerHTML = `
            <span class="badge-source">${this.formatSource()}</span>
            <span class="badge-details">
                ${sourceTypeIcon}
                ${authorityIndicator}
                ${this.formatTemporalBadge()}
                ${confidenceDots}
            </span>
        `;

        this.container.appendChild(this.badge);
    }

    formatSource() {
        // Shorten common source names for badge display
        const sourceMap = {
            'USASpending.gov': 'USASpending',
            'OPM FedScope': 'FedScope',
            'Treasury Fiscal Data': 'Treasury',
            'Federal Register': 'Fed Register',
            'SEC EDGAR': 'SEC'
        };

        return sourceMap[this.config.source] || this.config.source;
    }

    createConfidenceDots() {
        const dotCount = this.getConfidenceDotCount();
        const dots = [];

        for (let i = 0; i < 4; i++) {
            const filled = i < dotCount;
            const dotClass = filled ? `filled ${this.config.confidence}` : '';
            dots.push(`<span class="confidence-dot ${dotClass}"></span>`);
        }

        return `<span class="confidence-dots">${dots.join('')}</span>`;
    }

    createSourceTypeIcon() {
        const sourceType = this.config.sourceType || 'VERIFIED';
        const icons = {
            'OFFICIAL': '🏛️',
            'VERIFIED': '✓',
            'AI_GENERATED': '🤖',
            'ESTIMATED': '📊',
            'HYBRID': '🔗'
        };

        const icon = icons[sourceType] || '?';
        return `<span class="source-type-icon" title="${sourceType}">${icon}</span>`;
    }

    getConfidenceDotCount() {
        switch (this.config.confidence) {
            case 'high': return 4;
            case 'medium': return 2;
            case 'low': return 1;
            default: return 2;
        }
    }

    // Phase 1 Enhancement Methods

    // Temporal health thresholds.
    // These are platform defaults intended for sources that publish on a
    // roughly annual cadence (FedScope, CBJ data). For sources with
    // different update frequencies (USASpending updates daily, GAO reports
    // are episodic), callers should pass an explicit
    // `temporalHealth: 'high' | 'medium' | 'caution' | 'warning'` in the
    // badge config so the badge reflects the source's own freshness norms.
    // Per-source threshold tables are deliberately not implemented here;
    // extend this if that becomes needed.
    calculateTemporalHealth() {
        if (this.config.temporalHealth) {
            return this.config.temporalHealth;
        }

        const daysSinceCollection = this.daysSinceCollection();
        if (daysSinceCollection === null) return 'unknown';

        if (daysSinceCollection <= 90) return 'high';
        if (daysSinceCollection <= 365) return 'medium';
        if (daysSinceCollection <= 540) return 'caution'; // 18 months
        return 'warning';
    }

    recordedDate() {
        return this.config.reviewedAt || this.config.collectedAt || this.config.lastUpdated;
    }

    // Days since the caller's date, or null when there is no usable date.
    daysSinceCollection() {
        const value = this.recordedDate();
        const time = value ? new Date(value).getTime() : NaN;
        return Number.isNaN(time) ? null : Math.floor((Date.now() - time) / (1000 * 60 * 60 * 24));
    }

    calculateAuthorityScore() {
        if (this.config.authorityScore) {
            return this.config.authorityScore;
        }

        const tierBaseScores = { 'A': 0.95, 'B': 0.85, 'C': 0.75, 'D': 0.65 };
        const baseScore = tierBaseScores[this.config.sourceTier] || 0.75;

        // Deductions for age and conflicts
        const daysSinceCollection = this.daysSinceCollection() ?? 0;
        const freshnessDeduction = Math.min(daysSinceCollection / 365 * 0.2, 0.2);
        const conflictDeduction = this.config.conflicts.length * 0.05;

        return Math.max(baseScore - freshnessDeduction - conflictDeduction, 0.5);
    }

    createAuthorityIndicator(tier, score) {
        const tierColors = {
            'A': '🟡', // Gold
            'B': '⚪', // Silver
            'C': '🔵', // Blue
            'D': '⚫'  // Grey
        };
        const tierIcon = tierColors[tier] || '🔵';
        return `<span class="authority-indicator" title="Authority: Tier ${tier} (${(score * 100).toFixed(0)}%)">${tierIcon}</span>`;
    }

    formatTemporalBadge() {
        const health = this.calculateTemporalHealth();
        // Distinct icons across two semantic axes: Tier B authority is ⚪, so
        // unknown temporal-health uses ❔ instead to avoid collision in the
        // badge row where both indicators render side-by-side.
        const healthIcons = {
            'high': '🟢',
            'medium': '🟡',
            'caution': '🟠',
            'warning': '🔴',
            'unknown': '❔'
        };
        if (!(health in healthIcons)) {
            console.warn('ProvenanceBadge: unrecognized temporal-health value', health);
        }
        const icon = healthIcons[health] || '❔';
        return `<span class="temporal-health ${health}" title="${this.formatTemporalDescription(health)}">${icon}</span>`;
    }

    createPanel() {
        this.panel = document.createElement('div');
        this.panel.className = 'provenance-panel';
        this.panel.setAttribute('role', 'region');
        this.panel.setAttribute('aria-label', 'Data source details');

        this.panel.innerHTML = this.generatePanelContent();
        this.container.appendChild(this.panel);
    }

    generatePanelContent() {
        const confidenceText = this.config.confidence.toUpperCase();
        const qualityIndicator = `<span class="data-quality-indicator data-quality-${this.config.confidence}"></span>`;
        const sourceType = this.config.sourceType || 'VERIFIED';
        const sourceTypeIcon = this.createSourceTypeIcon();
        const temporalHealth = this.calculateTemporalHealth();
        const authorityScore = this.calculateAuthorityScore();
        const tier = this.config.sourceTier || 'C';

        let content = `
            <button class="panel-close" aria-label="Close details">&times;</button>
            <div class="panel-header">Data Provenance & Attribution</div>

            <div class="panel-row">
                <span class="panel-label">Source:</span>
                <span class="panel-value">
                    ${this.config.sourceUrl ?
                        `<a href="${this.config.sourceUrl}" class="panel-link" target="_blank" rel="noopener">${this.config.source}</a>` :
                        this.config.source
                    }
                </span>
            </div>

            <div class="panel-row">
                <span class="panel-label">Authority:</span>
                <span class="panel-value">
                    Tier ${tier} - ${this.formatTierDescription(tier)}
                    <span class="authority-score">(${(authorityScore * 100).toFixed(0)}% confidence)</span>
                </span>
            </div>

            <div class="panel-row">
                <span class="panel-label">Source Type:</span>
                <span class="panel-value source-type-${sourceType.toLowerCase()}">
                    ${sourceTypeIcon} ${this.formatSourceType(sourceType)}
                </span>
            </div>

            <div class="panel-row">
                <span class="panel-label">Temporal Health:</span>
                <span class="panel-value temporal-${temporalHealth}">
                    ${this.formatTemporalBadge()} ${this.formatTemporalDescription(temporalHealth)}
                </span>
            </div>

            <div class="panel-row">
                <span class="panel-label">Data Quality:</span>
                <span class="panel-value">${qualityIndicator}${confidenceText}</span>
            </div>

            <div class="panel-row">
                <span class="panel-label">${this.config.reviewedAt ? 'Last reviewed' : 'Collected'}:</span>
                <span class="panel-value">${this.formatDate(this.recordedDate())}</span>
            </div>
        `;

        if (this.config.dataQuality) {
            content += `
                <div class="panel-row">
                    <span class="panel-label">Assessment:</span>
                    <span class="panel-value">${this.config.dataQuality}</span>
                </div>
            `;
        }

        if (this.config.derivation) {
            content += `
                <div class="panel-row">
                    <span class="panel-label">Calculation:</span>
                    <span class="panel-value">${this.config.derivation}</span>
                </div>
            `;
        }

        if (this.config.methodology) {
            content += `
                <div class="panel-row">
                    <span class="panel-label">Method:</span>
                    <span class="panel-value">
                        <a href="${this.config.methodology}" class="methodology-link" target="_blank">
                            View methodology
                        </a>
                    </span>
                </div>
            `;
        }

        if (this.config.fiscalYear) {
            content += `
                <div class="panel-row">
                    <span class="panel-label">Fiscal Year:</span>
                    <span class="panel-value">FY${this.config.fiscalYear}</span>
                </div>
            `;
        }

        if (this.config.conflicts && this.config.conflicts.length > 0) {
            content += `
                <div class="panel-row">
                    <span class="panel-label">⚠️ Conflicts:</span>
                    <span class="panel-value conflict-indicator">
                        ${this.config.conflicts.length} conflict(s) detected
                        <button class="view-conflicts-btn" onclick="this.showConflicts()">View Details</button>
                    </span>
                </div>
            `;
        }

        if (this.config.notes) {
            content += `
                <div class="panel-row">
                    <span class="panel-label">Notes:</span>
                    <span class="panel-value">${this.config.notes}</span>
                </div>
            `;
        }

        return content;
    }

    formatTierDescription(tier) {
        const descriptions = {
            'A': 'Primary/Atomic (Direct government APIs)',
            'B': 'Oversight/Synthesized (GAO, OIG, StratML)',
            'C': 'FORM Derived (Calculations, mappings)',
            'D': 'Contextual (News, external studies)'
        };
        return descriptions[tier] || 'Unknown classification';
    }

    formatTemporalDescription(health) {
        const descriptions = this.config.reviewedAt ? {
            'high': 'Source reviewed in the last 90 days',
            'medium': 'Source reviewed in the last year',
            'caution': 'Source last reviewed over a year ago',
            'warning': 'Source last reviewed over 18 months ago'
        } : {
            'high': 'Data is current (≤90 days)',
            'medium': 'Data is recent (≤1 year)',
            'caution': 'Data aging (>1 year)',
            'warning': 'Data is stale (>18 months)'
        };
        return descriptions[health] || 'Unknown freshness';
    }

    formatSourceType(sourceType) {
        const types = {
            'OFFICIAL': 'Official Government Data',
            'VERIFIED': 'Verified Public Source',
            'AI_GENERATED': 'AI-Generated Analysis',
            'ESTIMATED': 'Estimated/Derived Data',
            'HYBRID': 'Multiple Sources Combined'
        };
        return types[sourceType] || sourceType;
    }

    formatDate(dateString) {
        if (!dateString) return 'Not recorded';
        // Show the day as written in the data, whatever the reader's time zone.
        // Anything else ('October 2026', 'Varies by agency') shows unchanged.
        const day = /^\d{4}-\d{2}-\d{2}/.exec(dateString);
        const date = new Date(day ? day[0] : NaN);
        if (Number.isNaN(date.getTime())) return dateString;
        return date.toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            timeZone: 'UTC'
        });
    }

    attachEventListeners() {
        // Badge click/keyboard events
        this.badge.addEventListener('click', (e) => {
            e.stopPropagation();
            this.togglePanel();
        });

        this.badge.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                this.togglePanel();
            }
        });

        // Panel close button
        const closeBtn = this.panel.querySelector('.panel-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                this.hidePanel();
            });
        }

        // Close panel when clicking outside
        document.addEventListener('click', (e) => {
            if (this.isExpanded &&
                !this.panel.contains(e.target) &&
                !this.badge.contains(e.target)) {
                this.hidePanel();
            }
        });

        // Escape key to close panel
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.isExpanded) {
                this.hidePanel();
                this.badge.focus();
            }
        });
    }

    togglePanel() {
        if (this.isExpanded) {
            this.hidePanel();
        } else {
            this.showPanel();
        }
    }

    showPanel() {
        // Hide any other open panels
        document.querySelectorAll('.provenance-panel.active').forEach(panel => {
            panel.classList.remove('active');
        });

        this.panel.classList.add('active');
        this.isExpanded = true;

        // Focus management for accessibility
        setTimeout(() => {
            const firstLink = this.panel.querySelector('a, button');
            if (firstLink) firstLink.focus();
        }, 300);
    }

    hidePanel() {
        this.panel.classList.remove('active');
        this.isExpanded = false;
    }

    updateConfig(newConfig) {
        this.config = { ...this.config, ...newConfig };
        this.refresh();
    }

    refresh() {
        // Remove existing elements
        if (this.badge) this.badge.remove();
        if (this.panel) this.panel.remove();

        // Recreate with updated config
        this.createBadge();
        this.createPanel();
        this.attachEventListeners();
    }

    destroy() {
        if (this.badge) this.badge.remove();
        if (this.panel) this.panel.remove();
        this.badge = null;
        this.panel = null;
        this.isExpanded = false;
    }

    // Static methods for common configurations
    static createUSASpendingBadge(container, options = {}) {
        return new ProvenanceBadge(container, {
            source: 'USASpending.gov',
            sourceUrl: 'https://www.usaspending.gov/api/v2/search/spending_by_award/',
            confidence: 'high',
            sourceType: 'OFFICIAL',
            sourceTier: 'A', // Tier A: Primary/Atomic government data
            methodology: '/sources.html#usaspending',
            ...options
        });
    }

    static createFedScopeBadge(container, options = {}) {
        return new ProvenanceBadge(container, {
            source: 'OPM FedScope',
            sourceUrl: 'https://www.fedscope.opm.gov/',
            confidence: 'high',
            sourceType: 'OFFICIAL',
            sourceTier: 'A', // Tier A: Primary government employment data
            methodology: '/sources.html#fedscope',
            ...options
        });
    }

    static createCalculatedBadge(container, derivation, options = {}) {
        return new ProvenanceBadge(container, {
            source: 'Calculated',
            confidence: 'high',
            sourceType: 'ESTIMATED',
            sourceTier: 'C', // Tier C: FORM derived calculations
            derivation: derivation,
            methodology: '/sources.html#calculations',
            ...options
        });
    }

    static createHHIBadge(container, options = {}) {
        return new ProvenanceBadge(container, {
            source: 'Calculated (HHI)',
            confidence: 'high',
            derivation: 'Σ(market_share_i)²',
            methodology: '/sources.html#hhi',
            notes: 'Herfindahl-Hirschman Index measuring market concentration',
            ...options
        });
    }

    static createEntropyBadge(container, options = {}) {
        return new ProvenanceBadge(container, {
            source: 'Calculated (Entropy)',
            confidence: 'high',
            derivation: '-Σ(p_i × log(p_i))',
            methodology: '/sources.html#shannon-entropy',
            notes: 'Shannon entropy measuring contractor diversity',
            ...options
        });
    }

    // External source badges with enhanced attribution
    // (See data/external_sources.json for the source registry, including
    // rejected sources and rejection rationales.)

    static createStratMLBadge(container, options = {}) {
        return new ProvenanceBadge(container, {
            source: 'StratML Repository',
            sourceUrl: 'https://stratml.us/drybridge/index.htm',
            confidence: 'high',
            sourceType: 'VERIFIED',
            sourceTier: 'B', // Tier B: Oversight/Synthesized government documents
            methodology: '/sources.html',
            notes: 'Strategic plans in machine-readable XML format. ANSI/AIIM 21:2009 standard.',
            derivation: '5,600+ strategic planning documents from federal agencies',
            lastUpdated: 'Varies by agency',
            ...options
        });
    }

    static createOMBFPIBadge(container, options = {}) {
        return new ProvenanceBadge(container, {
            source: 'Official OMB Federal Program Inventory',
            sourceUrl: 'https://fpi.omb.gov/',
            confidence: 'high',
            sourceType: 'OFFICIAL',
            sourceTier: 'A', // Tier A: Official OMB program data
            methodology: '/sources.html',
            notes: 'Official government program inventory. Limited scope, excludes DoD spending.',
            derivation: '2,600+ federal programs covering $7T in expenditures',
            lastUpdated: 'Source does not publish update dates',
            ...options
        });
    }

    static createHybridSourceBadge(container, primarySource, secondarySource, options = {}) {
        return new ProvenanceBadge(container, {
            source: `${primarySource} + ${secondarySource}`,
            confidence: 'medium',
            sourceType: 'HYBRID',
            sourceTier: 'C', // Tier C: FORM integrated analysis
            methodology: '/sources.html#hybrid-sources',
            notes: 'Combined data from multiple sources. See methodology for integration details.',
            derivation: 'Cross-referenced and validated across sources',
            ...options
        });
    }

    // Enhanced method for conflict-aware badges
    static createConflictAwareBadge(container, primarySource, conflicts = [], options = {}) {
        const temporalHealth = options.temporalHealth || 'medium';
        const tier = options.sourceTier || 'B';

        return new ProvenanceBadge(container, {
            source: primarySource,
            confidence: conflicts.length > 0 ? 'medium' : 'high',
            sourceType: 'VERIFIED',
            sourceTier: tier,
            temporalHealth: temporalHealth,
            conflicts: conflicts,
            methodology: '/sources.html#conflict-resolution',
            notes: conflicts.length > 0 ? `${conflicts.length} source conflict(s) detected and documented` : null,
            ...options
        });
    }

    // Example usage for multi-temporal data
    static createTemporalMixedBadge(container, options = {}) {
        return new ProvenanceBadge(container, {
            source: 'USASpending + FedScope',
            sourceType: 'HYBRID',
            sourceTier: 'B',
            confidence: 'medium',
            temporalHealth: 'caution',
            fiscalYear: '2024/2023',
            notes: 'Mixed temporal sources: USASpending FY2024 + FedScope FY2023',
            conflicts: ['temporal_mismatch'],
            methodology: '/sources.html#temporal-integration',
            ...options
        });
    }
}

// Global badge manager for coordinating multiple badges
window.ProvenanceBadgeManager = {
    badges: new Map(),

    register(id, badge) {
        this.badges.set(id, badge);
    },

    unregister(id) {
        const badge = this.badges.get(id);
        if (badge) {
            badge.destroy();
            this.badges.delete(id);
        }
    },

    hideAllPanels() {
        this.badges.forEach(badge => badge.hidePanel());
    },

    updateAllBadges(globalConfig) {
        this.badges.forEach(badge => badge.updateConfig(globalConfig));
    },

    getBadge(id) {
        return this.badges.get(id);
    }
};

// Export for module systems
if (typeof module !== 'undefined' && module.exports) {
    module.exports = ProvenanceBadge;
}

// Global assignment for direct script inclusion
window.ProvenanceBadge = ProvenanceBadge;