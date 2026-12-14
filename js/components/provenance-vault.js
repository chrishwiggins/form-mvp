/**
 * FORM Provenance Vault System (Phase 2 — in-memory only)
 *
 * Computes content-addressed (SHA-256) hashes of data snapshots and
 * caches them in an in-process Map for the lifetime of the page.
 *
 * R2 archival is NOT yet implemented. The `bucketUrl` config and the
 * `getSnapshot` fetch path are scaffolding for a future server-side
 * worker that would actually PUT/GET to a Cloudflare R2 bucket. Until
 * that worker exists, do not surface vault URLs in user-facing output
 * (citations, methodology pages, etc.) — they will not resolve.
 *
 * Honest claims this module currently makes:
 * - generateHash(data) -> SHA-256 hex string (real)
 * - createSnapshot(data) -> { hash, status: 'in_memory_only' } (real)
 * - getSnapshot(hash) within the same page session -> cached snapshot (real)
 * - getSnapshot(hash) across sessions or tabs -> rejects (no persistence)
 */

class ProvenanceVault {
    constructor(config = {}) {
        this.config = {
            // R2 configuration (will be set via environment)
            bucketUrl: config.bucketUrl || 'https://vault.form-research.org',
            retentionYears: config.retentionYears || 7,

            // Local cache for vault metadata
            cachePrefix: 'tsc-vault-',
            maxCacheAge: 1000 * 60 * 60, // 1 hour cache

            ...config
        };

        this.cache = new Map();
    }

    /**
     * Generate content-addressed hash for data
     */
    async generateHash(data) {
        const encoder = new TextEncoder();
        const dataBuffer = encoder.encode(JSON.stringify(data));
        const hashBuffer = await crypto.subtle.digest('SHA-256', dataBuffer);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    }

    /**
     * Create vault snapshot of data source
     */
    async createSnapshot(sourceData, metadata = {}) {
        try {
            const hash = await this.generateHash(sourceData);
            const timestamp = new Date().toISOString();

            const snapshot = {
                hash: hash,
                timestamp: timestamp,
                metadata: {
                    source: metadata.source || 'unknown',
                    sourceUrl: metadata.sourceUrl || null,
                    collectionMethod: metadata.collectionMethod || 'api',
                    dataSize: JSON.stringify(sourceData).length,
                    ...metadata
                },
                data: sourceData
            };

            // In-memory cache only. Persistent R2 archival is not yet wired
            // up; intentionally NOT returning a vault URL to prevent callers
            // from baking a non-resolving URL into citations.
            this.cache.set(hash, {
                snapshot: snapshot,
                timestamp: Date.now()
            });

            return {
                hash: hash,
                status: 'in_memory_only',
                timestamp: timestamp,
                size: snapshot.metadata.dataSize
            };

        } catch (error) {
            console.error('Vault snapshot creation failed:', error);
            throw new Error(`Failed to create vault snapshot: ${error.message}`);
        }
    }

    /**
     * Retrieve snapshot from in-memory cache.
     * Cross-session retrieval is not currently supported (no R2 backing).
     */
    async getSnapshot(hash) {
        const cached = this.cache.get(hash);
        if (cached && (Date.now() - cached.timestamp) < this.config.maxCacheAge) {
            return cached.snapshot;
        }
        throw new Error(`Vault snapshot not found in current session: ${hash}. Persistent vault retrieval requires server-side R2 (not yet wired).`);
    }

    /**
     * Check if snapshot exists in the in-memory cache for this session.
     */
    snapshotExists(hash) {
        return this.cache.has(hash);
    }

    /**
     * Generate methodology page link for a calculation type.
     * Returns an anchor on the canonical /sources.html page.
     */
    generateMethodologyLink(calculation) {
        const base = '/sources.html';
        const anchorMap = {
            'hhi': '#hhi',
            'entropy': '#shannon-entropy',
            'concentration': '#calculations',
            'contractor-aggregation': '#usaspending'
        };
        const anchor = anchorMap[calculation] || '#calculations';
        return `${base}${anchor}`;
    }

    /**
     * Cleanup old cache entries
     */
    cleanupCache() {
        const now = Date.now();
        for (const [hash, entry] of this.cache.entries()) {
            if (now - entry.timestamp > this.config.maxCacheAge) {
                this.cache.delete(hash);
            }
        }
    }

    /**
     * Get vault statistics
     */
    getVaultStats() {
        return {
            cacheSize: this.cache.size,
            persistenceStatus: 'in_memory_only',
            maxCacheAgeMinutes: this.config.maxCacheAge / 1000 / 60
        };
    }
}

// Global vault instance
window.TSCVault = new ProvenanceVault();

// Export for module systems
if (typeof module !== 'undefined' && module.exports) {
    module.exports = ProvenanceVault;
}