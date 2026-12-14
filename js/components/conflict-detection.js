/**
 * FORM Conflict Detection System
 *
 * Implements cross-source validation and conflict detection for government data.
 * Based on G2A recommendations for triangulation and confidence bands.
 *
 * Detects conflicts between:
 * - USASpending vs Budget Justification numbers
 * - FedScope employment vs strategic plan staffing targets
 * - GAO findings vs agency performance claims
 */

class ConflictDetector {
    constructor(config = {}) {
        this.config = {
            // Conflict detection thresholds
            varianceThreshold: config.varianceThreshold || 0.10, // 10%
            significantAmount: config.significantAmount || 1000000, // $1M

            // Confidence scoring
            tierConfidence: {
                'A': 0.95, // Primary government APIs
                'B': 0.85, // Oversight/synthesized
                'C': 0.75, // FORM derived
                'D': 0.65  // External references
            },

            ...config
        };

        this.conflictRegistry = new Map();
    }

    /**
     * Detect conflicts between multiple data sources
     */
    detectConflicts(sources, metric = 'value') {
        const conflicts = [];

        for (let i = 0; i < sources.length; i++) {
            for (let j = i + 1; j < sources.length; j++) {
                const conflict = this.compareValues(sources[i], sources[j], metric);
                if (conflict) {
                    conflicts.push(conflict);
                }
            }
        }

        return conflicts;
    }

    /**
     * Compare two values for significant variance
     */
    compareValues(sourceA, sourceB, metric = 'value') {
        const valueA = this.extractValue(sourceA, metric);
        const valueB = this.extractValue(sourceB, metric);

        if (valueA === null || valueB === null) {
            return null; // Cannot compare
        }

        const variance = Math.abs(valueA - valueB);
        const percentVariance = variance / Math.max(valueA, valueB);

        if (percentVariance > this.config.varianceThreshold &&
            variance > this.config.significantAmount) {

            return {
                type: 'value_variance',
                severity: this.calculateSeverity(percentVariance),
                sourceA: {
                    name: sourceA.source || 'Unknown',
                    value: valueA,
                    tier: sourceA.tier || 'D',
                    timestamp: sourceA.timestamp || null
                },
                sourceB: {
                    name: sourceB.source || 'Unknown',
                    value: valueB,
                    tier: sourceB.tier || 'D',
                    timestamp: sourceB.timestamp || null
                },
                variance: variance,
                percentVariance: percentVariance,
                description: this.generateConflictDescription(sourceA, sourceB, variance, percentVariance)
            };
        }

        return null;
    }

    /**
     * Extract numeric value from source data
     */
    extractValue(source, metric) {
        if (typeof source[metric] === 'number') {
            return source[metric];
        }

        if (typeof source[metric] === 'string') {
            // Parse currency strings like "$66.3B"
            const cleaned = source[metric].replace(/[\$,\s]/g, '');
            const multiplier = this.getMultiplier(cleaned);
            const number = parseFloat(cleaned.replace(/[KMBT]/i, ''));

            if (!isNaN(number)) {
                return number * multiplier;
            }
        }

        return null;
    }

    /**
     * Get multiplier for K/M/B/T notation
     */
    getMultiplier(str) {
        if (str.match(/T$/i)) return 1e12;
        if (str.match(/B$/i)) return 1e9;
        if (str.match(/M$/i)) return 1e6;
        if (str.match(/K$/i)) return 1e3;
        return 1;
    }

    /**
     * Calculate conflict severity based on variance
     */
    calculateSeverity(percentVariance) {
        if (percentVariance > 0.5) return 'critical';
        if (percentVariance > 0.25) return 'high';
        if (percentVariance > 0.1) return 'medium';
        return 'low';
    }

    /**
     * Generate human-readable conflict description
     */
    generateConflictDescription(sourceA, sourceB, variance, percentVariance) {
        const formatCurrency = (amount) => {
            if (amount >= 1e12) return `$${(amount / 1e12).toFixed(1)}T`;
            if (amount >= 1e9) return `$${(amount / 1e9).toFixed(1)}B`;
            if (amount >= 1e6) return `$${(amount / 1e6).toFixed(1)}M`;
            return `$${amount.toLocaleString()}`;
        };

        const valueA = this.extractValue(sourceA, 'value');
        const valueB = this.extractValue(sourceB, 'value');

        return `${sourceA.source || 'Source A'}: ${formatCurrency(valueA)} vs ` +
               `${sourceB.source || 'Source B'}: ${formatCurrency(valueB)} ` +
               `(${(percentVariance * 100).toFixed(1)}% variance, ${formatCurrency(variance)} difference)`;
    }

    /**
     * Triangulate conflicts using a third source as tie-breaker
     */
    triangulateConflict(conflict, tieBreakerSource) {
        const tieBreakerValue = this.extractValue(tieBreakerSource, 'value');

        if (tieBreakerValue === null) {
            return {
                ...conflict,
                triangulation: 'inconclusive',
                reason: 'Tie-breaker source has no comparable value'
            };
        }

        const valueA = conflict.sourceA.value;
        const valueB = conflict.sourceB.value;

        const distanceA = Math.abs(tieBreakerValue - valueA) / valueA;
        const distanceB = Math.abs(tieBreakerValue - valueB) / valueB;

        let resolution;
        if (distanceA < distanceB) {
            resolution = 'supports_a';
        } else if (distanceB < distanceA) {
            resolution = 'supports_b';
        } else {
            resolution = 'neutral';
        }

        return {
            ...conflict,
            triangulation: {
                resolution: resolution,
                tieBreaker: {
                    source: tieBreakerSource.source || 'Tie-breaker',
                    value: tieBreakerValue,
                    tier: tieBreakerSource.tier || 'D'
                },
                distanceA: distanceA,
                distanceB: distanceB
            }
        };
    }

    /**
     * Register a conflict for tracking
     */
    registerConflict(conflictId, conflict) {
        this.conflictRegistry.set(conflictId, {
            ...conflict,
            id: conflictId,
            registeredAt: new Date().toISOString(),
            status: 'open'
        });
    }

    /**
     * Resolve a conflict with explanation
     */
    resolveConflict(conflictId, resolution, explanation = null) {
        const conflict = this.conflictRegistry.get(conflictId);
        if (conflict) {
            conflict.status = 'resolved';
            conflict.resolution = resolution;
            conflict.explanation = explanation;
            conflict.resolvedAt = new Date().toISOString();
        }
    }

    /**
     * Get all conflicts for a specific metric or source
     */
    getConflicts(filter = {}) {
        const conflicts = Array.from(this.conflictRegistry.values());

        if (filter.source) {
            return conflicts.filter(c =>
                c.sourceA.name === filter.source ||
                c.sourceB.name === filter.source
            );
        }

        if (filter.severity) {
            return conflicts.filter(c => c.severity === filter.severity);
        }

        if (filter.status) {
            return conflicts.filter(c => c.status === filter.status);
        }

        return conflicts;
    }

    /**
     * Generate conflict UI display data
     */
    generateConflictUI(conflict) {
        const severityIcons = {
            'critical': '🚨',
            'high': '⚠️',
            'medium': '⚡',
            'low': 'ℹ️'
        };

        const tierIcons = {
            'A': '🟡', // Gold
            'B': '⚪', // Silver
            'C': '🔵', // Blue
            'D': '⚫'  // Gray
        };

        return {
            icon: severityIcons[conflict.severity] || 'ℹ️',
            title: `Source Conflict Detected`,
            severity: conflict.severity.toUpperCase(),
            description: conflict.description,
            sources: [
                {
                    name: conflict.sourceA.name,
                    value: conflict.sourceA.value,
                    tier: conflict.sourceA.tier,
                    icon: tierIcons[conflict.sourceA.tier] || '⚫'
                },
                {
                    name: conflict.sourceB.name,
                    value: conflict.sourceB.value,
                    tier: conflict.sourceB.tier,
                    icon: tierIcons[conflict.sourceB.tier] || '⚫'
                }
            ],
            variance: {
                absolute: conflict.variance,
                percentage: (conflict.percentVariance * 100).toFixed(1)
            },
            triangulation: conflict.triangulation || null,
            actionable: conflict.severity === 'critical' || conflict.severity === 'high'
        };
    }

    /**
     * Calculate confidence adjustment based on conflicts
     */
    calculateConfidenceAdjustment(sourceTier, conflicts) {
        const baseConfidence = this.config.tierConfidence[sourceTier] || 0.65;
        const conflictDeduction = conflicts.length * 0.05; // 5% per conflict

        return Math.max(baseConfidence - conflictDeduction, 0.3); // Minimum 30%
    }

    /**
     * Get conflict statistics
     */
    getConflictStats() {
        const conflicts = Array.from(this.conflictRegistry.values());
        const stats = {
            total: conflicts.length,
            open: conflicts.filter(c => c.status === 'open').length,
            resolved: conflicts.filter(c => c.status === 'resolved').length,
            severity: {
                critical: conflicts.filter(c => c.severity === 'critical').length,
                high: conflicts.filter(c => c.severity === 'high').length,
                medium: conflicts.filter(c => c.severity === 'medium').length,
                low: conflicts.filter(c => c.severity === 'low').length
            }
        };

        return stats;
    }
}

// Global conflict detector instance
window.TSCConflicts = new ConflictDetector();

// Export for module systems
if (typeof module !== 'undefined' && module.exports) {
    module.exports = ConflictDetector;
}