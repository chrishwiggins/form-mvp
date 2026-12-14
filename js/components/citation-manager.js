/**
 * Citation Manager
 *
 * Builds the citations behind "Cite this source" on the Sources page, and the
 * citation dialog used by the assessment page.
 */

class CitationManager {
    constructor() {
        // Legacy assessment citation properties
        this.citations = [];
        this.currentFieldId = null;
        this.dialogOpen = false;
    }

    /**
     * Cite a source itself, not FORM's copy of it: its own title and address,
     * and the day the reader cites it. Sources here are living web pages and
     * databases with no single publication date, so none is given.
     *
     * data: { title, url, id }
     */
    generateCitation(data, style = 'apa', today = new Date()) {
        return { style, formatted: this.formatCitation(data, style, today) };
    }

    formatCitation({ title, url, id }, style, today) {
        const year = today.getFullYear();
        const month = String(today.getMonth() + 1).padStart(2, '0');
        const day = String(today.getDate()).padStart(2, '0');
        const longDate = today.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
        // MLA shortens every month except May, June and July
        const mlaMonth = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'][today.getMonth()];

        switch (style) {
            case 'chicago':
                return `"${title}." Accessed ${longDate}. ${url}.`;
            case 'mla':
                return `"${title}." ${url}. Accessed ${today.getDate()} ${mlaMonth} ${year}.`;
            case 'bibtex':
                return [
                    `@misc{${this.citationSlug({ id, title })},`,
                    `    title={{${title}}},`,
                    `    howpublished={\\url{${url}}},`,
                    `    note={Accessed ${year}-${month}-${day}}`,
                    '}'
                ].join('\n');
            case 'ris':
                return [
                    'TY  - ELEC',
                    `TI  - ${title}`,
                    `UR  - ${url}`,
                    `Y2  - ${year}/${month}/${day}`,
                    'ER  - ',
                    ''
                ].join('\n');
            default:
                return `${title}. (n.d.). Retrieved ${longDate}, from ${url}`;
        }
    }

    citationSlug({ id, title }) {
        return String(id || title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    }

    /**
     * Create citation modal UI
     */
    createCitationModal(data, targetElement) {
        const modal = document.createElement('div');
        modal.className = 'citation-modal-overlay';
        modal.innerHTML = `
            <div class="citation-modal">
                <div class="citation-header">
                    <h3>Cite this source</h3>
                    <button class="citation-close" aria-label="Close">&times;</button>
                </div>

                <div class="citation-content">
                    <div class="citation-tabs">
                        <button class="citation-tab active" data-format="apa">APA</button>
                        <button class="citation-tab" data-format="chicago">Chicago</button>
                        <button class="citation-tab" data-format="mla">MLA</button>
                        <button class="citation-tab" data-format="bibtex">BibTeX</button>
                        <button class="citation-tab" data-format="ris">RIS</button>
                    </div>

                    <div class="citation-body">
                        <div class="citation-text-container">
                            <textarea class="citation-text" readonly></textarea>
                        </div>

                        <div class="citation-actions">
                            <button class="citation-copy" data-action="copy">Copy Citation</button>
                            <button class="citation-download" data-action="download">Download .txt</button>
                        </div>

                        <div class="citation-metadata">
                            <div class="metadata-item">
                                <strong>Source:</strong> ${data.source || 'Unknown'}
                            </div>
                            ${data.url ? `<div class="metadata-item"><strong>Original Source URL:</strong> <a href="${data.url}" target="_blank" rel="noopener noreferrer">${data.url}</a></div>` : ''}
                        </div>
                    </div>
                </div>
            </div>
        `;

        // Initial citation display
        this.updateCitationDisplay(modal, data, 'apa');

        // Tab switching
        modal.addEventListener('click', (e) => {
            if (e.target.classList.contains('citation-tab')) {
                // Update active tab
                modal.querySelectorAll('.citation-tab').forEach(tab => tab.classList.remove('active'));
                e.target.classList.add('active');

                // Update citation display
                const format = e.target.dataset.format;
                this.updateCitationDisplay(modal, data, format);
            }

            // Close modal
            if (e.target.classList.contains('citation-close') || e.target.classList.contains('citation-modal-overlay')) {
                document.body.removeChild(modal);
            }

            // Copy citation
            if (e.target.dataset.action === 'copy') {
                const textarea = modal.querySelector('.citation-text');
                textarea.select();
                document.execCommand('copy');

                // Visual feedback
                const button = e.target;
                const originalText = button.textContent;
                button.textContent = 'Copied!';
                setTimeout(() => button.textContent = originalText, 1500);
            }

            // Download citation
            if (e.target.dataset.action === 'download') {
                const activeTab = modal.querySelector('.citation-tab.active');
                const format = activeTab.dataset.format;
                this.downloadCitation(data, format);
            }
        });

        document.body.appendChild(modal);
        return modal;
    }

    /**
     * Update citation display in modal
     */
    updateCitationDisplay(modal, data, format) {
        const citation = this.generateCitation(data, format);
        const textarea = modal.querySelector('.citation-text');
        textarea.value = citation.formatted;

        // Update download button text
        const downloadButton = modal.querySelector('.citation-download');
        const extensions = {
            'bibtex': '.bib',
            'ris': '.ris',
            'apa': '.txt',
            'chicago': '.txt',
            'mla': '.txt'
        };
        downloadButton.textContent = `Download ${extensions[format] || '.txt'}`;
    }

    /**
     * Download citation as file
     */
    downloadCitation(data, format) {
        const citation = this.generateCitation(data, format);
        const filename = `citation-${this.citationSlug(data)}.${format === 'bibtex' ? 'bib' : format === 'ris' ? 'ris' : 'txt'}`;

        const blob = new Blob([citation.formatted], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    /**
     * Add "Cite This Data" button to any element
     */
    addCitationButton(targetElement, data, options = {}) {
        const button = document.createElement('button');
        button.className = `citation-trigger ${options.className || ''}`;
        button.innerHTML = options.icon ?
            `${options.icon} ${options.text || 'Cite This Data'}` :
            (options.text || 'Cite This Data');

        button.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.createCitationModal(data, targetElement);
        });

        if (options.position === 'prepend') {
            targetElement.insertBefore(button, targetElement.firstChild);
        } else {
            targetElement.appendChild(button);
        }

        return button;
    }

    /**
     * Initialize citation manager
     */
    async init() {
        this.createCitationDialog();
        await this.loadCitations();
    }

    /**
     * Create citation dialog modal
     */
    createCitationDialog() {
        const dialog = document.createElement('div');
        dialog.id = 'citation-dialog';
        dialog.className = 'hidden fixed inset-0 bg-black bg-opacity-75 z-50 flex items-center justify-center p-4';
        dialog.innerHTML = `
            <div class="bg-gray-900 border-2 border-gray-700 rounded-lg max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col">
                <!-- Header -->
                <div class="p-6 border-b border-gray-700 flex items-center justify-between">
                    <h3 class="text-xl font-bold text-gray-50">Citation Library</h3>
                    <button id="close-citation-dialog"
                            class="text-gray-400 hover:text-gray-200 transition-colors text-2xl"
                            title="Close">
                        ×
                    </button>
                </div>

                <!-- Search and Filter -->
                <div class="p-6 border-b border-gray-700">
                    <div class="flex gap-4 mb-4">
                        <div class="flex-1">
                            <input type="text"
                                   id="citation-search"
                                   class="w-full px-4 py-2 rounded-lg border bg-gray-800 border-gray-600 text-gray-200 focus:ring-2 focus:ring-purple-500"
                                   placeholder="Search citations by title or excerpt...">
                        </div>
                        <button id="add-new-citation-btn"
                                class="px-6 py-2 bg-purple-600 hover:bg-purple-700 text-white font-medium rounded-lg transition-colors whitespace-nowrap">
                            + Add New
                        </button>
                    </div>

                    <div class="flex gap-4">
                        <select id="citation-type-filter"
                                class="px-4 py-2 rounded-lg border bg-gray-800 border-gray-600 text-gray-200">
                            <option value="">All Types</option>
                            <option value="official_document">Official Document</option>
                            <option value="congressional_testimony">Congressional Testimony</option>
                            <option value="foia_response">FOIA Response</option>
                            <option value="media_report">Media Report</option>
                            <option value="expert_analysis">Expert Analysis</option>
                        </select>
                    </div>
                </div>

                <!-- Citation List -->
                <div id="citation-list" class="flex-1 overflow-y-auto p-6">
                    <div class="text-center text-gray-400 py-8">
                        Loading citations...
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(dialog);

        // Attach event listeners
        document.getElementById('close-citation-dialog').addEventListener('click', () => {
            this.closeDialog();
        });

        document.getElementById('citation-search').addEventListener('input', (e) => {
            this.filterCitations(e.target.value);
        });

        document.getElementById('citation-type-filter').addEventListener('change', (e) => {
            this.filterCitations(document.getElementById('citation-search').value, e.target.value);
        });

        document.getElementById('add-new-citation-btn').addEventListener('click', () => {
            this.showNewCitationForm();
        });

        // Close on outside click
        dialog.addEventListener('click', (e) => {
            if (e.target === dialog) {
                this.closeDialog();
            }
        });
    }

    /**
     * Load citations from API
     */
    async loadCitations() {
        try {
            const response = await fetch('/api/citations?limit=100');
            if (!response.ok) {
                throw new Error('Failed to load citations');
            }

            const data = await response.json();
            this.citations = data.citations || [];

            return true;
        } catch (error) {
            console.error('Error loading citations:', error);
            this.citations = [];
            return false;
        }
    }

    /**
     * Open citation dialog
     */
    openCitationDialog(fieldId) {
        this.currentFieldId = fieldId;
        this.dialogOpen = true;

        const dialog = document.getElementById('citation-dialog');
        dialog.classList.remove('hidden');

        // Render citations
        this.renderCitationList(this.citations);
    }

    /**
     * Close citation dialog
     */
    closeDialog() {
        this.dialogOpen = false;
        const dialog = document.getElementById('citation-dialog');
        dialog.classList.add('hidden');
        this.currentFieldId = null;

        // Clear search
        document.getElementById('citation-search').value = '';
        document.getElementById('citation-type-filter').value = '';
    }

    /**
     * Render citation list
     */
    renderCitationList(citations) {
        const container = document.getElementById('citation-list');
        if (!container) return;

        if (citations.length === 0) {
            container.innerHTML = `
                <div class="text-center text-gray-400 py-8">
                    <p class="mb-2">No citations found</p>
                    <p class="text-sm">Try adjusting your search or add a new citation</p>
                </div>
            `;
            return;
        }

        container.innerHTML = citations.map(citation => `
            <div class="bg-black border border-gray-700 rounded-lg p-4 mb-4 hover:border-purple-500 transition-colors">
                <div class="flex items-start justify-between mb-2">
                    <div class="flex-1">
                        <h4 class="text-base font-medium text-gray-200 mb-1">
                            ${this.escapeHtml(citation.title)}
                        </h4>
                        <div class="flex items-center gap-3 text-xs text-gray-400 mb-2">
                            <span class="px-2 py-1 bg-gray-800 rounded">
                                ${this.formatSourceType(citation.type)}
                            </span>
                            ${citation.date ? `<span>${citation.date}</span>` : ''}
                            ${citation.reliability_score ? `
                                <span class="flex items-center gap-1">
                                    Reliability: <span class="text-purple-400">${citation.reliability_score}%</span>
                                </span>
                            ` : ''}
                        </div>
                        ${citation.excerpt ? `
                            <p class="text-sm text-gray-400 line-clamp-2 mb-2">
                                ${this.escapeHtml(citation.excerpt)}
                            </p>
                        ` : ''}
                        ${citation.url ? `
                            <a href="${this.escapeHtml(citation.url)}"
                               target="_blank"
                               rel="noopener noreferrer"
                               class="text-xs text-purple-400 hover:text-purple-300 transition-colors">
                                View source →
                            </a>
                        ` : ''}
                    </div>
                    <button class="select-citation-btn ml-4 px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
                            data-citation-id="${citation.id}">
                        Select
                    </button>
                </div>
            </div>
        `).join('');

        // Attach select listeners
        container.querySelectorAll('.select-citation-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const citationId = e.target.dataset.citationId;
                this.selectCitation(citationId);
            });
        });
    }

    /**
     * Filter citations
     */
    filterCitations(searchTerm = '', typeFilter = '') {
        let filtered = [...this.citations];

        // Filter by search term
        if (searchTerm) {
            const term = searchTerm.toLowerCase();
            filtered = filtered.filter(c =>
                c.title.toLowerCase().includes(term) ||
                (c.excerpt && c.excerpt.toLowerCase().includes(term))
            );
        }

        // Filter by type
        if (typeFilter) {
            filtered = filtered.filter(c => c.type === typeFilter);
        }

        this.renderCitationList(filtered);
    }

    /**
     * Select citation and add to field
     */
    selectCitation(citationId) {
        if (!this.currentFieldId) return;

        // Add citation to field via FieldAssessor
        if (window.fieldAssessor) {
            window.fieldAssessor.addCitationToField(this.currentFieldId, citationId);
        }

        // Close dialog
        this.closeDialog();
    }

    /**
     * Show new citation form
     */
    showNewCitationForm() {
        const container = document.getElementById('citation-list');
        if (!container) return;

        container.innerHTML = `
            <div class="bg-black border-2 border-purple-500 rounded-lg p-6">
                <h4 class="text-lg font-bold text-gray-50 mb-4">Add New Citation</h4>

                <div class="space-y-4">
                    <div>
                        <label for="new-cit-title" class="block text-sm font-medium text-gray-300 mb-2">
                            Title <span class="text-red-400">*</span>
                        </label>
                        <input type="text"
                               id="new-cit-title"
                               class="w-full px-4 py-2 rounded-lg border bg-gray-800 border-gray-600 text-gray-200 focus:ring-2 focus:ring-purple-500"
                               placeholder="Document or source title...">
                    </div>

                    <div>
                        <label for="new-cit-type" class="block text-sm font-medium text-gray-300 mb-2">
                            Type <span class="text-red-400">*</span>
                        </label>
                        <select id="new-cit-type"
                                class="w-full px-4 py-2 rounded-lg border bg-gray-800 border-gray-600 text-gray-200">
                            <option value="">Select type...</option>
                            <option value="official_document">Official Document</option>
                            <option value="congressional_testimony">Congressional Testimony</option>
                            <option value="foia_response">FOIA Response</option>
                            <option value="media_report">Media Report</option>
                            <option value="expert_analysis">Expert Analysis</option>
                        </select>
                    </div>

                    <div>
                        <label for="new-cit-url" class="block text-sm font-medium text-gray-300 mb-2">
                            URL
                        </label>
                        <input type="url"
                               id="new-cit-url"
                               class="w-full px-4 py-2 rounded-lg border bg-gray-800 border-gray-600 text-gray-200 focus:ring-2 focus:ring-purple-500"
                               placeholder="https://...">
                    </div>

                    <div>
                        <label for="new-cit-date" class="block text-sm font-medium text-gray-300 mb-2">
                            Date
                        </label>
                        <input type="date"
                               id="new-cit-date"
                               class="w-full px-4 py-2 rounded-lg border bg-gray-800 border-gray-600 text-gray-200 focus:ring-2 focus:ring-purple-500">
                    </div>

                    <div>
                        <label for="new-cit-excerpt" class="block text-sm font-medium text-gray-300 mb-2">
                            Relevant Excerpt
                        </label>
                        <textarea id="new-cit-excerpt"
                                  rows="3"
                                  class="w-full px-4 py-2 rounded-lg border bg-gray-800 border-gray-600 text-gray-200 focus:ring-2 focus:ring-purple-500"
                                  placeholder="Quote or description of relevant information..."></textarea>
                    </div>

                    <div class="flex gap-4 pt-4">
                        <button id="save-citation-btn"
                                class="px-6 py-2 bg-purple-600 hover:bg-purple-700 text-white font-medium rounded-lg transition-colors">
                            Save Citation
                        </button>
                        <button id="cancel-citation-btn"
                                class="px-6 py-2 bg-gray-700 hover:bg-gray-600 text-gray-200 font-medium rounded-lg transition-colors">
                            Cancel
                        </button>
                    </div>
                </div>
            </div>
        `;

        // Attach event listeners
        document.getElementById('save-citation-btn').addEventListener('click', () => {
            this.saveNewCitation();
        });

        document.getElementById('cancel-citation-btn').addEventListener('click', () => {
            this.renderCitationList(this.citations);
        });
    }

    /**
     * Save new citation
     */
    async saveNewCitation() {
        const title = document.getElementById('new-cit-title').value.trim();
        const type = document.getElementById('new-cit-type').value;
        const url = document.getElementById('new-cit-url').value.trim();
        const date = document.getElementById('new-cit-date').value;
        const excerpt = document.getElementById('new-cit-excerpt').value.trim();

        // Validation
        if (!title || !type) {
            alert('Please provide a title and type for the citation.');
            return;
        }

        const citationData = {
            title,
            type,
            url: url || null,
            date: date || null,
            excerpt: excerpt || null
        };

        try {
            const response = await fetch('/api/citation', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(citationData)
            });

            if (!response.ok) {
                throw new Error('Failed to create citation');
            }

            const result = await response.json();
            const newCitation = result.citation;

            // Add to local list
            this.citations.unshift(newCitation);

            // Auto-select the new citation
            this.selectCitation(newCitation.id);

        } catch (error) {
            console.error('Error creating citation:', error);
            alert('Failed to create citation. Please try again.');
        }
    }

    /**
     * Format source type for display
     */
    formatSourceType(source) {
        return source
            .split('_')
            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
    }

    /**
     * Escape HTML to prevent XSS
     */
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
}

// Export for use in assessment-app.js
window.CitationManager = CitationManager;

// Used by the Cite this source buttons (js/external-sources-app.js)
window.TSCCitations = new CitationManager();
