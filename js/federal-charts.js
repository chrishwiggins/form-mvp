/**
 * Federal Workforce Analysis Charts
 * Chart.js visualizations for different views
 * NSF Light Theme - Now using shared ChartBuilder utilities
 */

import { ChartBuilder, Charts } from './shared/charts/chart-builder.js';
import { COLOR_PALETTES, CHART_COLORS } from './shared/utils/constants.js';
import { formatNumber, formatPercentage } from './shared/utils/data-formatters.js';

// Store current chart instance
let currentChart = null;

/**
 * Update chart based on current view
 */
function updateChart() {
    // Destroy existing chart if exists
    if (currentChart) {
        currentChart.destroy();
        currentChart = null;
    }

    const ctx = document.getElementById('workforce-chart');
    if (!ctx) return;

    // Render chart based on current view
    switch(currentView) {
        case 'category':
            currentChart = createCategoryChart(ctx);
            break;
        case 'severity':
            currentChart = createSeverityChart(ctx);
            break;
        case 'top-reductions':
            currentChart = createTopReductionsChart(ctx, 15);
            break;
        case 'top-cuts':
            currentChart = createTopCutsChart(ctx, 15);
            break;
        case 'all':
            currentChart = createOverviewChart(ctx);
            break;
    }

    // Add provenance badge after chart is created
    if (currentChart && typeof addProvenanceBadgeToChart === 'function') {
        setTimeout(() => {
            addProvenanceBadgeToChart('workforce-chart', getFederalChartsProvenance(currentView));
        }, 100);
    }
}

/**
 * Category summary chart (horizontal bar by category)
 */
function createCategoryChart(ctx) {
    const chartData = {
        labels: federalData.categories.map(c => truncateName(c.name, 30)),
        // Signed change, so a category that grew plots above zero in blue
        // instead of as a red "reduction" (outside review, 2026-12-13).
        values: federalData.categories.map(c => c.total_change)
    };
    const isCut = federalData.categories.map(c => c.total_change < 0);

    const builder = new ChartBuilder(ctx.id);
    return builder.barChart(chartData, {
        label: 'Workforce change since January 2025',
        color: isCut.map(cut => cut ? 'rgba(227, 28, 61, 0.7)' : 'rgba(0, 113, 188, 0.7)'),
        borderColor: isCut.map(cut => cut ? 'rgba(227, 28, 61, 1)' : 'rgba(0, 113, 188, 1)'),
        formatY: formatNumber,
        maxRotation: 45,
        title: '',  // No title needed - shown in page header
        formatTooltip: (value, context) => {
            const idx = context.dataIndex;
            const category = federalData.categories[idx];
            return [
                `Change: ${formatNumber(category.total_change)}`,
                `Agencies: ${category.agencies}`,
                `Percent: ${formatPercentage(category.percent_change / 100)}`,
                `Jan 2025: ${formatNumber(category.total_jan_2025)}`,
                `${federalData.stats.current_month}: ${formatNumber(category.total_current)}`
            ];
        },
        chartOptions: {
            plugins: { legend: { display: false } }
        }
    });
}

/**
 * Severity distribution chart (doughnut)
 */
function createSeverityChart(ctx) {
    // NSF color scheme matching severity levels
    const severityColors = [
        'rgba(227, 28, 61, 0.8)',   // >30% reduction - NSF red
        'rgba(205, 32, 38, 0.8)',   // Heavy - darker red
        'rgba(253, 184, 30, 0.8)',  // Moderate - NSF yellow
        'rgba(155, 218, 241, 0.8)', // Light - NSF light cyan
        'rgba(46, 133, 64, 0.8)',   // Minimal - NSF green
        'rgba(0, 113, 188, 0.8)'    // Growing - NSF blue
    ];

    const chartData = {
        labels: federalData.severity_levels.map(s => s.level),
        values: federalData.severity_levels.map(s => s.count),
        total: federalData.severity_levels.reduce((sum, l) => sum + l.count, 0)
    };

    const builder = new ChartBuilder(ctx.id);
    return builder.doughnutChart(chartData, {
        colors: severityColors,
        formatTooltip: (value, context) => {
            const level = federalData.severity_levels[context.dataIndex];
            const percent = ((level.count / chartData.total) * 100).toFixed(1);
            return `${level.count} agencies (${percent}%)`;
        },
        chartOptions: {
            plugins: {
                legend: {
                    position: 'right',
                    labels: { padding: 15, font: { size: 12 } }
                }
            }
        }
    });
}

/**
 * Top reductions chart (horizontal bar, sorted by %)
 */
function createTopReductionsChart(ctx, n) {
    const agencies = federalData.filteredAgencies
        .filter(a => a.percent_change < 0)
        .sort((a, b) => a.percent_change - b.percent_change)
        .slice(0, n);

    const labels = agencies.map(a => truncateName(a.department, 40));
    const data = agencies.map(a => Math.abs(a.percent_change));
    const changes = agencies.map(a => a.change);

    return new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: 'Percent Reduction',
                data: data,
                backgroundColor: 'rgba(0, 113, 188, 0.7)',  // NSF Blue
                borderColor: 'rgba(0, 113, 188, 1)',
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    grid: { display: false },
                    ticks: {
                        color: '#323A45',
                        font: { size: 9 },
                        maxRotation: 45,
                        minRotation: 45
                    }
                },
                y: {
                    grid: { color: 'rgba(174, 176, 181, 0.3)' },
                    ticks: {
                        color: '#323A45',
                        callback: (val) => val + '%'
                    },
                    title: {
                        display: true,
                        text: 'Percent Reduction',
                        color: '#323A45'
                    }
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(255, 255, 255, 0.95)',
                    titleColor: '#112E51',
                    bodyColor: '#323A45',
                    borderColor: '#AEB0B5',
                    borderWidth: 1,
                    callbacks: {
                        label: (context) => {
                            const idx = context.dataIndex;
                            const agency = agencies[idx];
                            return [
                                `Percent: ${agency.percent_change.toFixed(1)}%`,
                                `Reduction: ${agency.change.toLocaleString()}`,
                                `Jan 2025: ${agency.jan_2025.toLocaleString()}`,
                                `${federalData.stats.current_month}: ${agency.current.toLocaleString()}`,
                                ...otherMembersLines(agency)
                            ];
                        }
                    }
                }
            }
        }
    });
}

/**
 * Top cuts chart (horizontal bar, sorted by absolute change)
 */
function createTopCutsChart(ctx, n) {
    const agencies = federalData.filteredAgencies
        .filter(a => a.change < 0)
        .sort((a, b) => a.change - b.change)
        .slice(0, n);

    const labels = agencies.map(a => truncateName(a.department, 40));
    const data = agencies.map(a => Math.abs(a.change));

    return new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: 'Positions Reduced',
                data: data,
                backgroundColor: 'rgba(227, 28, 61, 0.7)',  // NSF Red
                borderColor: 'rgba(227, 28, 61, 1)',
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    grid: { display: false },
                    ticks: {
                        color: '#323A45',
                        font: { size: 9 },
                        maxRotation: 45,
                        minRotation: 45
                    }
                },
                y: {
                    grid: { color: 'rgba(174, 176, 181, 0.3)' },
                    ticks: {
                        color: '#323A45',
                        callback: (val) => val.toLocaleString()
                    },
                    title: {
                        display: true,
                        text: 'Positions Reduced',
                        color: '#323A45'
                    }
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(255, 255, 255, 0.95)',
                    titleColor: '#112E51',
                    bodyColor: '#323A45',
                    borderColor: '#AEB0B5',
                    borderWidth: 1,
                    callbacks: {
                        label: (context) => {
                            const idx = context.dataIndex;
                            const agency = agencies[idx];
                            return [
                                `Reduction: ${agency.change.toLocaleString()}`,
                                `Percent: ${agency.percent_change.toFixed(1)}%`,
                                `Jan 2025: ${agency.jan_2025.toLocaleString()}`,
                                `${federalData.stats.current_month}: ${agency.current.toLocaleString()}`,
                                ...otherMembersLines(agency)
                            ];
                        }
                    }
                }
            }
        }
    });
}

/**
 * Overview chart (showing overall distribution)
 */
function createOverviewChart(ctx) {
    // Show top 20 agencies by workforce size
    const agencies = federalData.filteredAgencies.slice()
        .sort((a, b) => b.jan_2025 - a.jan_2025)
        .slice(0, 20);

    const labels = agencies.map(a => truncateName(a.department, 35));
    const jan2025Data = agencies.map(a => a.jan_2025);
    const may2026Data = agencies.map(a => a.current);

    return new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Jan 2025',
                    data: jan2025Data,
                    backgroundColor: 'rgba(174, 176, 181, 0.7)',  // Gray
                    borderColor: 'rgba(91, 97, 107, 1)',
                    borderWidth: 1
                },
                {
                    label: federalData.stats.current_month,
                    data: may2026Data,
                    backgroundColor: 'rgba(0, 113, 188, 0.7)',  // NSF Blue
                    borderColor: 'rgba(0, 113, 188, 1)',
                    borderWidth: 1
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    grid: { display: false },
                    ticks: {
                        color: '#323A45',
                        font: { size: 9 },
                        maxRotation: 45,
                        minRotation: 45
                    }
                },
                y: {
                    grid: { color: 'rgba(174, 176, 181, 0.3)' },
                    ticks: {
                        color: '#323A45',
                        callback: (val) => window.formatAxisThousands(val)
                    },
                    title: {
                        display: true,
                        text: 'Workforce Size',
                        color: '#323A45'
                    }
                }
            },
            plugins: {
                legend: {
                    display: true,
                    position: 'top',
                    labels: {
                        color: '#323A45',
                        padding: 15
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(255, 255, 255, 0.95)',
                    titleColor: '#112E51',
                    bodyColor: '#323A45',
                    borderColor: '#AEB0B5',
                    borderWidth: 1,
                    callbacks: {
                        label: (context) => {
                            const value = context.parsed.y;
                            return `${context.dataset.label}: ${value.toLocaleString()}`;
                        },
                        // The "Other agencies" bar names what it combines once,
                        // under the last dataset's line.
                        afterBody: (items) => {
                            const agency = items.length ? agencies[items[0].dataIndex] : null;
                            return otherMembersLines(agency);
                        }
                    }
                }
            }
        }
    });
}

/**
 * Lines naming the agencies the "Other agencies" entry combines (empty for
 * any other row). js/shared/workforce-grouping.js builds that entry.
 */
function otherMembersLines(agency) {
    const G = typeof window !== 'undefined' ? window.WorkforceGrouping : null;
    return G ? G.otherMembersLines(agency) : [];
}

/**
 * Utility: Truncate name for chart labels
 */
function truncateName(name, maxLen) {
    if (name.length <= maxLen) return name;
    return name.substring(0, maxLen) + '...';
}

/**
 * Get provenance configuration for federal workforce charts
 */
function getFederalChartsProvenance(viewType) {
    const baseConfig = {
        source: 'OPM FedScope',
        sourceUrl: 'https://www.fedscope.opm.gov/',
        confidence: 'high',
        lastUpdated: '2025-11-01',
        methodology: '/sources.html#fedscope',
        notes: 'Federal civilian workforce data from Office of Personnel Management'
    };

    switch (viewType) {
        case 'category':
            return {
                ...baseConfig,
                derivation: `Workforce changes by job category (Jan 2025 - ${federalData.stats.current_month})`,
                notes: 'Federal employee counts aggregated by job classification'
            };
        case 'severity':
            return {
                ...baseConfig,
                derivation: 'Distribution by reduction severity level',
                notes: 'Agencies grouped by percentage workforce reduction'
            };
        case 'top-reductions':
            return {
                ...baseConfig,
                derivation: 'Top 15 agencies by absolute workforce reduction',
                notes: 'Ranked by total employee count decrease'
            };
        case 'top-cuts':
            return {
                ...baseConfig,
                derivation: 'Top 15 agencies by percentage workforce reduction',
                notes: 'Ranked by percentage decrease from baseline'
            };
        case 'all':
            return {
                ...baseConfig,
                derivation: 'Largest 20 entries by Jan 2025 headcount: 24 CFO Act agencies and select independent agencies, the latter combined as "Other agencies"',
                notes: 'Defense appears as its Army, Navy, Air Force and Defense-wide components'
            };
        default:
            return baseConfig;
    }
}

/**
 * Helper function to add provenance badges to federal charts
 * Made available globally for use by other chart functions
 */
function addProvenanceBadgeToChart(canvasId, config = {}) {
    if (typeof ProvenanceBadge === 'undefined') return;

    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const container = canvas.closest('.chart-container') || canvas.parentElement;
    if (!container) return;

    // Ensure container has relative positioning for badge placement
    if (getComputedStyle(container).position === 'static') {
        container.style.position = 'relative';
    }

    try {
        const badge = new ProvenanceBadge(container, config);

        // Register with global manager if available
        if (window.ProvenanceBadgeManager) {
            window.ProvenanceBadgeManager.register(`${canvasId}-badge`, badge);
        }
    } catch (error) {
        console.warn(`Failed to create provenance badge for ${canvasId}:`, error);
    }
}

// Legacy global exports for compatibility with federal-app.js
if (typeof window !== 'undefined') {
    window.updateChart = updateChart;
    window.truncateName = truncateName;
    window.addProvenanceBadgeToChart = addProvenanceBadgeToChart;
    window.getFederalChartsProvenance = getFederalChartsProvenance;
}
