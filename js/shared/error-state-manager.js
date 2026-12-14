/**
 * Error State Manager
 *
 * Provides consistent error handling and UI feedback across the FORM platform.
 * Ensures uniform styling and behavior for error states, loading states, and user feedback.
 */

class ErrorStateManager {
    constructor() {
        this.activeErrors = new Map();
        this.defaultDuration = 5000; // 5 seconds
    }

    /**
     * Show error banner with consistent styling
     */
    showError(container, config = {}) {
        const {
            message = 'An error occurred',
            type = 'high', // 'high', 'medium', 'low'
            showRetry = false,
            retryCallback = null,
            duration = this.defaultDuration,
            id = `error_${Date.now()}`
        } = config;

        // Remove existing error if present
        this.clearError(container, id);

        const errorBanner = document.createElement('div');
        errorBanner.className = `error-banner alert-${type}`;
        errorBanner.id = id;
        errorBanner.setAttribute('role', 'alert');
        errorBanner.setAttribute('aria-live', 'polite');

        let retryButton = '';
        if (showRetry && retryCallback) {
            retryButton = `<button class="error-retry-btn" data-retry="true">Retry</button>`;
        }

        errorBanner.innerHTML = `
            <span class="error-message">${message}</span>
            ${retryButton}
            <button class="error-close-btn" data-close="true" style="float: right; background: none; border: none; color: inherit; cursor: pointer; font-size: 16px; padding: 0 4px;">×</button>
        `;

        // Insert at top of container
        container.insertBefore(errorBanner, container.firstChild);

        // Attach event listeners
        if (showRetry && retryCallback) {
            const retryBtn = errorBanner.querySelector('[data-retry="true"]');
            retryBtn?.addEventListener('click', () => {
                this.clearError(container, id);
                retryCallback();
            });
        }

        const closeBtn = errorBanner.querySelector('[data-close="true"]');
        closeBtn?.addEventListener('click', () => {
            this.clearError(container, id);
        });

        // Store error reference
        this.activeErrors.set(id, {
            element: errorBanner,
            container: container,
            timeout: null
        });

        // Auto-hide after duration (unless permanent)
        if (duration > 0) {
            const timeout = setTimeout(() => {
                this.clearError(container, id);
            }, duration);

            this.activeErrors.get(id).timeout = timeout;
        }

        return id;
    }

    /**
     * Show success message with consistent styling
     */
    showSuccess(container, message, duration = 3000) {
        return this.showError(container, {
            message: message,
            type: 'success',
            showRetry: false,
            duration: duration,
            id: `success_${Date.now()}`
        });
    }

    /**
     * Show loading state
     */
    showLoading(container, message = 'Loading...') {
        const loadingId = `loading_${Date.now()}`;
        const loadingDiv = document.createElement('div');
        loadingDiv.className = 'loading-state';
        loadingDiv.id = loadingId;
        loadingDiv.innerHTML = `
            <div class="loading-spinner"></div>
            <span class="loading-message">${message}</span>
        `;

        container.appendChild(loadingDiv);

        this.activeErrors.set(loadingId, {
            element: loadingDiv,
            container: container,
            timeout: null
        });

        return loadingId;
    }

    /**
     * Clear specific error by ID
     */
    clearError(container, id) {
        const error = this.activeErrors.get(id);
        if (error) {
            if (error.timeout) {
                clearTimeout(error.timeout);
            }
            if (error.element && error.element.parentNode) {
                error.element.remove();
            }
            this.activeErrors.delete(id);
        } else {
            // Fallback: remove by ID if direct reference not found
            const element = container.querySelector(`#${id}`);
            if (element) {
                element.remove();
            }
        }
    }

    /**
     * Clear all errors in a container
     */
    clearAllErrors(container) {
        // Remove by class selectors
        const errorElements = container.querySelectorAll('.error-banner, .loading-state, .alert-high, .alert-medium');
        errorElements.forEach(element => element.remove());

        // Clear from active errors map
        for (const [id, error] of this.activeErrors.entries()) {
            if (error.container === container) {
                if (error.timeout) {
                    clearTimeout(error.timeout);
                }
                this.activeErrors.delete(id);
            }
        }
    }

    /**
     * Update provenance badge error state
     */
    setProvenanceBadgeError(badge, errorMessage) {
        badge.classList.add('error');
        badge.setAttribute('aria-label', `Data source error: ${errorMessage}`);
        badge.title = errorMessage;
    }

    /**
     * Clear provenance badge error state
     */
    clearProvenanceBadgeError(badge) {
        badge.classList.remove('error');
        badge.removeAttribute('title');
        // Restore original aria-label
        const source = badge.querySelector('.badge-source')?.textContent || 'Unknown';
        badge.setAttribute('aria-label', `Data source: ${source}. Click for details.`);
    }

    /**
     * Global error handler for fetch operations
     */
    handleFetchError(error, container, config = {}) {
        let message = 'Failed to load data';
        let showRetry = true;

        if (error instanceof TypeError && error.message.includes('fetch')) {
            message = 'Network error - check your connection';
        } else if (error.status === 404) {
            message = 'Data not found';
            showRetry = false;
        } else if (error.status >= 500) {
            message = 'Server error - please try again later';
        } else if (error.status === 429) {
            message = 'Too many requests - please wait a moment';
        }

        return this.showError(container, {
            message: message,
            type: 'high',
            showRetry: showRetry,
            ...config
        });
    }
}

// Global instance
window.ErrorStateManager = window.ErrorStateManager || new ErrorStateManager();

// CSS for loading spinner
const loadingStyles = `
.loading-state {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 16px;
    background: rgba(255, 255, 255, 0.95);
    border-radius: 4px;
    margin: 8px 0;
}

.loading-spinner {
    width: 16px;
    height: 16px;
    border: 2px solid #e5e7eb;
    border-top: 2px solid #3b82f6;
    border-radius: 50%;
    animation: spin 1s linear infinite;
}

.loading-message {
    font-size: 14px;
    color: #6b7280;
}

@keyframes spin {
    0% { transform: rotate(0deg); }
    100% { transform: rotate(360deg); }
}

.error-close-btn {
    opacity: 0.7;
    transition: opacity 0.2s ease;
}

.error-close-btn:hover {
    opacity: 1;
}
`;

// Inject loading styles if not already present
if (!document.getElementById('error-state-styles')) {
    const styleSheet = document.createElement('style');
    styleSheet.id = 'error-state-styles';
    styleSheet.textContent = loadingStyles;
    document.head.appendChild(styleSheet);
}