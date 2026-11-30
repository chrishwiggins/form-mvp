/**
 * Frontend API Client for Live Contractor Data
 *
 * Provides a clean interface between the frontend and the contractor API
 * with loading states, error handling, and caching support.
 */

// Global state for contractor data
window.contractorAPIState = {
    cache: new Map(),
    loading: new Set(),
    currentRequests: new Map(),
    performanceMetrics: {
        requests: 0,
        cacheHits: 0,
        cacheMisses: 0,
        errors: 0,
        totalResponseTime: 0,
        responseTimes: []
    }
};

/**
 * Main contractor API client
 */
window.ContractorAPI = {

    /**
     * Fetch contractors for an agency with pagination
     */
    async fetchContractors(agencyId, options = {}) {
        const {
            fiscalYear = 2025,
            limit = 20,
            page = 1,
            all = false
        } = options;

        // Generate cache key
        const cacheKey = `${agencyId}:${fiscalYear}:${limit}:${page}:${all}`;

        // Return cached data if available
        if (window.contractorAPIState.cache.has(cacheKey)) {
            const cached = window.contractorAPIState.cache.get(cacheKey);
            // Return cached data if less than 5 minutes old
            if (Date.now() - cached.timestamp < 5 * 60 * 1000) {
                this.recordMetrics('cache_hit');
                return { ...cached.data, fromCache: true };
            }
        }

        // Prevent duplicate requests
        if (window.contractorAPIState.loading.has(cacheKey)) {
            // Wait for existing request
            return await window.contractorAPIState.currentRequests.get(cacheKey);
        }

        // Mark as loading
        window.contractorAPIState.loading.add(cacheKey);

        // Build URL and parameters
        const params = new URLSearchParams({
            fiscal_year: fiscalYear.toString(),
            limit: all ? '-1' : limit.toString(),
            page: page.toString()
        });

        if (all) {
            params.append('all', 'true');
        }

        const url = `/api/contractors/${agencyId}?${params.toString()}`;

        // Create request promise
        const requestPromise = this._makeRequest(url, cacheKey);
        window.contractorAPIState.currentRequests.set(cacheKey, requestPromise);

        try {
            const result = await requestPromise;
            return result;
        } finally {
            // Clean up
            window.contractorAPIState.loading.delete(cacheKey);
            window.contractorAPIState.currentRequests.delete(cacheKey);
        }
    },

    /**
     * Fetch year-over-year contractor comparison
     */
    async fetchContractorComparison(agencyId, currentYear = 2025, previousYear = 2024) {
        const cacheKey = `compare:${agencyId}:${currentYear}:${previousYear}`;

        // Check cache first
        if (window.contractorAPIState.cache.has(cacheKey)) {
            const cached = window.contractorAPIState.cache.get(cacheKey);
            if (Date.now() - cached.timestamp < 10 * 60 * 1000) { // 10 minute cache
                return { ...cached.data, fromCache: true };
            }
        }

        if (window.contractorAPIState.loading.has(cacheKey)) {
            return await window.contractorAPIState.currentRequests.get(cacheKey);
        }

        window.contractorAPIState.loading.add(cacheKey);

        const params = new URLSearchParams({
            current_year: currentYear.toString(),
            previous_year: previousYear.toString()
        });

        const url = `/api/contractors/${agencyId}/compare?${params.toString()}`;

        const requestPromise = this._makeRequest(url, cacheKey);
        window.contractorAPIState.currentRequests.set(cacheKey, requestPromise);

        try {
            const result = await requestPromise;
            return result;
        } finally {
            window.contractorAPIState.loading.delete(cacheKey);
            window.contractorAPIState.currentRequests.delete(cacheKey);
        }
    },

    /**
     * Internal request method with error handling and fallbacks
     */
    async _makeRequest(url, cacheKey) {
        const startTime = performance.now();

        try {
            console.log(`Fetching contractor data: ${url}`);

            const response = await fetch(url, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json'
                },
                credentials: 'same-origin' // Include auth cookie
            });

            if (!response.ok) {
                throw new Error(`API request failed: ${response.status} ${response.statusText}`);
            }

            const data = await response.json();
            const endTime = performance.now();
            const duration = Math.round(endTime - startTime);

            // Record performance metrics
            this.recordMetrics('cache_miss', duration);

            // Cache successful response
            window.contractorAPIState.cache.set(cacheKey, {
                data: data,
                timestamp: Date.now()
            });

            console.log(`API request completed in ${duration}ms`);
            return data;

        } catch (error) {
            const endTime = performance.now();
            const duration = Math.round(endTime - startTime);

            // Record error metrics
            this.recordMetrics('error', duration, error);

            console.warn('Contractor API request failed:', error.message);

            // Try to return stale cached data as fallback
            if (window.contractorAPIState.cache.has(cacheKey)) {
                const staleData = window.contractorAPIState.cache.get(cacheKey);
                console.log('Returning stale cached data as fallback');
                return {
                    ...staleData.data,
                    fromCache: true,
                    stale: true,
                    error: error.message
                };
            }

            // Try static JSON fallback
            try {
                console.log('Attempting fallback to static JSON data...');
                const staticData = await this._loadStaticFallback();
                return {
                    ...staticData,
                    fallback: true,
                    error: error.message
                };
            } catch (fallbackError) {
                console.error('Static fallback also failed:', fallbackError.message);
                throw new Error(`Both live API and static fallback failed: ${error.message}`);
            }
        }
    },

    /**
     * Fallback to static JSON data (existing system)
     */
    async _loadStaticFallback() {
        const [contractsData, changesData] = await Promise.all([
            fetch('data/usaspending_contracts.json').then(r => r.json()),
            fetch('data/usaspending_contracts_fy2024.json').then(r => r.json()).catch(() => null)
        ]);

        return {
            contractsData,
            changesData,
            staticFallback: true
        };
    },

    /**
     * Clear all cached data
     */
    clearCache() {
        window.contractorAPIState.cache.clear();
        console.log('Contractor API cache cleared');
    },

    /**
     * Get cache statistics
     */
    getCacheStats() {
        const metrics = window.contractorAPIState.performanceMetrics;
        const avgResponseTime = metrics.requests > 0
            ? Math.round(metrics.totalResponseTime / metrics.requests)
            : 0;
        const cacheHitRate = (metrics.cacheHits + metrics.cacheMisses) > 0
            ? Math.round((metrics.cacheHits / (metrics.cacheHits + metrics.cacheMisses)) * 100)
            : 0;

        return {
            cacheSize: window.contractorAPIState.cache.size,
            loadingRequests: window.contractorAPIState.loading.size,
            activeRequests: window.contractorAPIState.currentRequests.size,
            performance: {
                totalRequests: metrics.requests,
                cacheHits: metrics.cacheHits,
                cacheMisses: metrics.cacheMisses,
                errors: metrics.errors,
                cacheHitRate: `${cacheHitRate}%`,
                averageResponseTime: `${avgResponseTime}ms`,
                recentResponseTimes: metrics.responseTimes.slice(-10)
            }
        };
    },

    /**
     * Record performance metrics
     */
    recordMetrics(type, duration = 0, error = null) {
        const metrics = window.contractorAPIState.performanceMetrics;

        metrics.requests++;

        if (type === 'cache_hit') {
            metrics.cacheHits++;
        } else if (type === 'cache_miss') {
            metrics.cacheMisses++;
            metrics.totalResponseTime += duration;
            metrics.responseTimes.push(duration);

            // Keep only last 100 response times for memory efficiency
            if (metrics.responseTimes.length > 100) {
                metrics.responseTimes = metrics.responseTimes.slice(-100);
            }
        }

        if (error) {
            metrics.errors++;
        }
    },

    /**
     * Get performance summary for debugging
     */
    getPerformanceSummary() {
        const stats = this.getCacheStats();
        return {
            summary: `${stats.performance.totalRequests} requests, ${stats.performance.cacheHitRate} cache hit rate, ${stats.performance.averageResponseTime} avg response`,
            details: stats.performance
        };
    }
};

/**
 * Pagination control component
 */
window.ContractorPagination = {

    /**
     * Render pagination controls for contractor table
     */
    render(containerId, pagination, onPageChange, onLimitChange) {
        const container = document.getElementById(containerId);
        if (!container) return;

        const {
            page = 1,
            limit = 20,
            totalResults = 0,
            hasMore = false
        } = pagination;

        const totalPages = limit > 0 ? Math.ceil(totalResults / limit) : 1;
        const showPagination = totalResults > limit || hasMore;

        let html = '<div class="contractor-pagination">';

        // Items per page selector
        html += `
            <div class="pagination-controls">
                <label for="${containerId}-limit">Show:</label>
                <select id="${containerId}-limit" class="pagination-select">
                    <option value="20" ${limit === 20 ? 'selected' : ''}>20 per page</option>
                    <option value="50" ${limit === 50 ? 'selected' : ''}>50 per page</option>
                    <option value="100" ${limit === 100 ? 'selected' : ''}>100 per page</option>
                    <option value="-1" ${limit === -1 ? 'selected' : ''}>Show all</option>
                </select>
            </div>
        `;

        // Page navigation (only if paginated)
        if (showPagination && limit > 0) {
            html += `
                <div class="pagination-nav">
                    <button
                        class="pagination-btn"
                        data-page="${page - 1}"
                        ${page <= 1 ? 'disabled' : ''}
                    >
                        Previous
                    </button>
                    <span class="pagination-info">
                        Page ${page}${totalPages > 1 ? ` of ${totalPages}` : ''}
                        ${totalResults > 0 ? `(${totalResults.toLocaleString()} total)` : ''}
                    </span>
                    <button
                        class="pagination-btn"
                        data-page="${page + 1}"
                        ${!hasMore && page >= totalPages ? 'disabled' : ''}
                    >
                        Next
                    </button>
                </div>
            `;
        }

        html += '</div>';
        container.innerHTML = html;

        // Bind event handlers
        const limitSelect = document.getElementById(`${containerId}-limit`);
        if (limitSelect && onLimitChange) {
            limitSelect.addEventListener('change', (e) => {
                const newLimit = parseInt(e.target.value);
                onLimitChange(newLimit === -1 ? -1 : newLimit);
            });
        }

        const pageButtons = container.querySelectorAll('.pagination-btn');
        pageButtons.forEach(button => {
            if (!button.disabled && onPageChange) {
                button.addEventListener('click', (e) => {
                    const newPage = parseInt(e.target.dataset.page);
                    if (newPage > 0) {
                        onPageChange(newPage);
                    }
                });
            }
        });
    }
};

/**
 * Loading state management
 */
window.ContractorLoading = {

    /**
     * Show loading skeleton for contractor table
     */
    showTableSkeleton(containerId, rowCount = 5) {
        const container = document.getElementById(containerId);
        if (!container) return;

        let html = '<div class="contractor-loading">';
        html += '<div class="loading-message">Loading contractors...</div>';
        html += '<div class="loading-skeleton">';

        for (let i = 0; i < rowCount; i++) {
            html += `
                <div class="skeleton-row">
                    <div class="skeleton-cell skeleton-name"></div>
                    <div class="skeleton-cell skeleton-amount"></div>
                    <div class="skeleton-cell skeleton-amount"></div>
                    <div class="skeleton-cell skeleton-change"></div>
                    <div class="skeleton-cell skeleton-change"></div>
                </div>
            `;
        }

        html += '</div></div>';
        container.innerHTML = html;
    },

    /**
     * Show error state with fallback message
     */
    showError(containerId, error, hasStaticFallback = false) {
        const container = document.getElementById(containerId);
        if (!container) return;

        const html = `
            <div class="contractor-error">
                <div class="error-icon">⚠️</div>
                <div class="error-message">
                    <h4>Unable to load live contractor data</h4>
                    <p>${error}</p>
                    ${hasStaticFallback ?
                        '<p class="error-note">Showing cached data from last update.</p>' :
                        '<p class="error-note">Please try refreshing the page.</p>'
                    }
                </div>
                <button onclick="location.reload()" class="retry-btn">Retry</button>
            </div>
        `;
        container.innerHTML = html;
    }
};

console.log('Contractor API client loaded successfully');