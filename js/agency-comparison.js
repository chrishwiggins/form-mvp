/**
 * Agency Comparison Module
 * Advanced multi-agency contract spending analysis with statistical insights
 * Enhanced with variance analysis, growth patterns, and dependency metrics
 */

(function () {
    'use strict';

    let contractsData = null;
    let changesData = null;
    let selectedAgencies = [];
    let comparisonChart = null;
    let timelineChart = null;
    let varianceChart = null;
    let growthChart = null;

    // Analysis cache for performance
    const analysisCache = new Map();

    // Statistical thresholds
    const OUTLIER_THRESHOLD = 2.0; // z-score
    const HIGH_GROWTH_THRESHOLD = 0.15; // 15%
    const HIGH_DEPENDENCY_THRESHOLD = 0.3; // 30% revenue from one agency

    // Agency configuration: the 24 CFO Act agencies from window.CFO_ACT
    // (js/shared/cfo-act.js), statutory order, canonical short names and
    // colours, the same set contract-display.js uses (batch B5 of
    // [internal note, not in this copy]; was a private list of 9). Filled at init.
    let AGENCY_IDS = [];
    const AGENCY_NAMES = {};
    const AGENCY_COLORS = {};

    function loadAgencySet() {
        const C = window.CFO_ACT;
        if (!C || !C.order) {
            console.error('agency-comparison.js: window.CFO_ACT missing; load js/shared/cfo-act.js');
            return;
        }
        AGENCY_IDS = C.order.slice();
        C.order.forEach(k => {
            AGENCY_NAMES[k] = C.byKey[k].short;
            AGENCY_COLORS[k] = C.byKey[k].color;
        });
    }

    function init() {
        loadAgencySet();
        loadData();
        setupComparisonControls();
    }

    function loadData() {
        Promise.all([
            fetch('/data/usaspending_contracts.json').then(r => r.json()),
            fetch('/data/usaspending_changes.json').then(r => r.json())
        ])
        .then(([contracts, changes]) => {
            contractsData = contracts;
            changesData = changes;
            console.log('Agency comparison data loaded');
        })
        .catch(error => {
            console.error('Failed to load comparison data:', error);
        });
    }

    function setupComparisonControls() {
        // Create agency checkboxes for comparison
        const checkboxContainer = document.getElementById('comparison-checkboxes');
        if (!checkboxContainer) return;

        AGENCY_IDS.forEach(agencyId => {
            const label = document.createElement('label');
            label.style.cssText = 'display: flex; align-items: center; gap: 4px; font-size: 13px; cursor: pointer;';

            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = agencyId;
            checkbox.addEventListener('change', updateSelectedAgencies);

            const span = document.createElement('span');
            span.textContent = AGENCY_NAMES[agencyId];

            label.appendChild(checkbox);
            label.appendChild(span);
            checkboxContainer.appendChild(label);
        });

        // Setup metric selector
        const metricSelect = document.getElementById('comparison-metric');
        if (metricSelect) {
            metricSelect.addEventListener('change', renderComparison);

            // Add advanced analysis options
            const advancedOptions = [
                '<option value="variance_analysis">Variance Analysis</option>',
                '<option value="growth_patterns">Growth Patterns</option>',
                '<option value="market_concentration">Market Concentration</option>',
                '<option value="dependency_analysis">Dependency Analysis</option>'
            ];
            metricSelect.innerHTML += advancedOptions.join('');
        }
    }

    function updateSelectedAgencies() {
        const checkboxes = document.querySelectorAll('#comparison-checkboxes input[type="checkbox"]');
        selectedAgencies = Array.from(checkboxes)
            .filter(cb => cb.checked)
            .map(cb => cb.value);

        renderComparison();
    }

    function showComparisonView(primaryAgency) {
        document.getElementById('single-agency-view').style.display = 'none';
        document.getElementById('multi-agency-view').style.display = 'block';
        document.getElementById('comparison-controls').style.display = 'block';

        // Pre-select the primary agency
        const primaryCheckbox = document.querySelector(`#comparison-checkboxes input[value="${primaryAgency}"]`);
        if (primaryCheckbox) {
            primaryCheckbox.checked = true;
            updateSelectedAgencies();
        }
    }

    function hideComparisonView() {
        document.getElementById('single-agency-view').style.display = 'grid';
        document.getElementById('multi-agency-view').style.display = 'none';
        document.getElementById('comparison-controls').style.display = 'none';
    }

    // ================================
    // STATISTICAL UTILITY FUNCTIONS
    // ================================

    function calculateMean(values) {
        return values.reduce((sum, val) => sum + val, 0) / values.length;
    }

    function calculateStandardDeviation(values) {
        const mean = calculateMean(values);
        const squaredDifferences = values.map(val => Math.pow(val - mean, 2));
        const variance = calculateMean(squaredDifferences);
        return Math.sqrt(variance);
    }

    function calculatePercentiles(values) {
        const sorted = [...values].sort((a, b) => a - b);
        const q1 = sorted[Math.floor(sorted.length * 0.25)];
        const median = sorted[Math.floor(sorted.length * 0.5)];
        const q3 = sorted[Math.floor(sorted.length * 0.75)];
        return { q1, median, q3 };
    }

    function identifyOutliers(values, threshold = OUTLIER_THRESHOLD) {
        const mean = calculateMean(values);
        const std = calculateStandardDeviation(values);
        return values.map((val, idx) => ({
            value: val,
            index: idx,
            zScore: Math.abs((val - mean) / std),
            isOutlier: Math.abs((val - mean) / std) > threshold
        }));
    }

    function calculateGrowthRate(oldValue, newValue) {
        if (oldValue === 0) return newValue > 0 ? 1 : 0;
        return (newValue - oldValue) / oldValue;
    }

    function calculateHerfindahlIndex(marketShares) {
        return marketShares.reduce((sum, share) => sum + Math.pow(share, 2), 0);
    }

    // ================================
    // CACHING SYSTEM
    // ================================

    function getCachedAnalysis(key) {
        return analysisCache.get(key);
    }

    function setCachedAnalysis(key, data) {
        analysisCache.set(key, data);
    }

    function clearAnalysisCache() {
        analysisCache.clear();
    }

    function renderComparison() {
        if (!contractsData || selectedAgencies.length === 0) return;

        const metric = document.getElementById('comparison-metric').value;
        const title = document.getElementById('comparison-title');

        switch (metric) {
            case 'total_spending':
                renderTotalSpendingComparison();
                title.textContent = 'Total Contract Spending by Agency';
                break;
            case 'top_categories':
                renderTopCategoriesComparison();
                title.textContent = 'Top 5 Spending Categories by Agency';
                break;
            case 'contractor_overlap':
                renderContractorOverlap();
                title.textContent = 'Shared Top Contractors';
                break;
            case 'timeline':
                renderTimelineComparison();
                title.textContent = 'Spending Timeline (FY2024 vs FY2025)';
                break;
            case 'variance_analysis':
                renderVarianceAnalysis();
                title.textContent = 'Spending Variance Analysis';
                break;
            case 'growth_patterns':
                renderGrowthPatterns();
                title.textContent = 'Growth Patterns Analysis (FY2024-2025)';
                break;
            case 'market_concentration':
                renderMarketConcentration();
                title.textContent = 'Market Concentration Analysis';
                break;
            case 'dependency_analysis':
                renderDependencyAnalysis();
                title.textContent = 'Contractor Dependency Analysis';
                break;
        }
    }

    function renderTotalSpendingComparison() {
        const canvas = document.getElementById('comparison-chart');
        if (!canvas || !contractsData) return;

        const ctx = canvas.getContext('2d');

        // Calculate total spending per agency
        const agencyTotals = selectedAgencies.map(agencyId => {
            const agency = contractsData.agencies[agencyId];
            if (!agency) return { agency: agencyId, total: 0 };

            const total = agency.spending_by_category.reduce((sum, cat) => sum + cat.amount, 0);
            return {
                agency: agencyId,
                total: total,
                name: AGENCY_NAMES[agencyId]
            };
        }).sort((a, b) => b.total - a.total);

        // Destroy existing chart
        if (comparisonChart) {
            comparisonChart.destroy();
        }

        comparisonChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: agencyTotals.map(d => d.name),
                datasets: [{
                    label: 'Contract Spending (FY2025)',
                    data: agencyTotals.map(d => d.total / 1e9), // Convert to billions
                    backgroundColor: agencyTotals.map(d => AGENCY_COLORS[d.agency]),
                    borderColor: agencyTotals.map(d => AGENCY_COLORS[d.agency]),
                    borderWidth: 1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        title: {
                            display: true,
                            text: 'Billions USD'
                        },
                        ticks: {
                            callback: function(value) {
                                return '$' + value.toFixed(0) + 'B';
                            }
                        }
                    }
                }
            }
        });
    }

    function renderTopCategoriesComparison() {
        const canvas = document.getElementById('comparison-chart');
        if (!canvas || !contractsData) return;

        const ctx = canvas.getContext('2d');

        // Get top 5 categories for each agency
        const datasets = [];
        const allCategories = new Set();

        selectedAgencies.forEach(agencyId => {
            const agency = contractsData.agencies[agencyId];
            if (!agency) return;

            const topCategories = agency.spending_by_category
                .slice(0, 5)
                .forEach(cat => allCategories.add(cat.name));
        });

        const categoryArray = Array.from(allCategories);

        selectedAgencies.forEach(agencyId => {
            const agency = contractsData.agencies[agencyId];
            if (!agency) return;

            const categoryMap = new Map();
            agency.spending_by_category.forEach(cat => {
                categoryMap.set(cat.name, cat.amount / 1e9);
            });

            datasets.push({
                label: AGENCY_NAMES[agencyId],
                data: categoryArray.map(cat => categoryMap.get(cat) || 0),
                backgroundColor: AGENCY_COLORS[agencyId],
                borderColor: AGENCY_COLORS[agencyId],
                borderWidth: 1
            });
        });

        // Destroy existing chart
        if (comparisonChart) {
            comparisonChart.destroy();
        }

        comparisonChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: categoryArray.map(cat => cat.length > 40 ? cat.substring(0, 37) + '...' : cat),
                datasets: datasets
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: true,
                        position: 'top'
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        stacked: false,
                        title: {
                            display: true,
                            text: 'Billions USD'
                        }
                    },
                    x: {
                        ticks: {
                            maxRotation: 45,
                            minRotation: 45
                        }
                    }
                }
            }
        });
    }

    function renderContractorOverlap() {
        const canvas = document.getElementById('comparison-chart');
        if (!canvas || !contractsData) return;

        // Find shared contractors
        const contractorMaps = selectedAgencies.map(agencyId => {
            const agency = contractsData.agencies[agencyId];
            if (!agency) return new Map();

            const map = new Map();
            agency.top_contractors.forEach(contractor => {
                map.set(contractor.name, contractor.amount);
            });
            return map;
        });

        const sharedContractors = [];
        const allContractors = new Set();
        contractorMaps.forEach(map => {
            map.forEach((amount, name) => allContractors.add(name));
        });

        allContractors.forEach(contractorName => {
            const agencies = contractorMaps
                .map((map, idx) => ({
                    agency: selectedAgencies[idx],
                    amount: map.get(contractorName) || 0
                }))
                .filter(item => item.amount > 0);

            if (agencies.length > 1) {
                sharedContractors.push({
                    name: contractorName,
                    agencies: agencies,
                    totalAmount: agencies.reduce((sum, a) => sum + a.amount, 0)
                });
            }
        });

        // Sort by total amount
        sharedContractors.sort((a, b) => b.totalAmount - a.totalAmount);

        // Render shared contractors table
        const tableContainer = document.getElementById('shared-contractors-table');
        if (tableContainer) {
            if (sharedContractors.length === 0) {
                tableContainer.innerHTML = '<p style="color: #6b7280; text-align: center; padding: 20px;">No shared contractors found</p>';
            } else {
                let html = '<table style="width: 100%; font-size: 12px;">';
                html += '<thead><tr style="background: #f3f4f6;"><th style="padding: 8px; text-align: left;">Contractor</th><th style="padding: 8px; text-align: right;">Total</th></tr></thead>';
                html += '<tbody>';

                sharedContractors.slice(0, 10).forEach(contractor => {
                    html += `<tr style="border-bottom: 1px solid #e5e7eb;">`;
                    html += `<td style="padding: 8px;">`;
                    html += `<div style="font-weight: 500;">${contractor.name}</div>`;
                    html += `<div style="font-size: 11px; color: #6b7280;">`;
                    contractor.agencies.forEach(agency => {
                        html += `<span style="color: ${AGENCY_COLORS[agency.agency]};">${AGENCY_NAMES[agency.agency]}</span> `;
                    });
                    html += `</div></td>`;
                    html += `<td style="padding: 8px; text-align: right; font-weight: 500;">$${(contractor.totalAmount / 1e9).toFixed(1)}B</td>`;
                    html += `</tr>`;
                });

                html += '</tbody></table>';
                tableContainer.innerHTML = html;
            }
        }

        // Hide the main comparison chart for this view
        const chartCanvas = document.getElementById('comparison-chart');
        if (chartCanvas) {
            chartCanvas.style.display = 'none';
        }
    }

    function renderTimelineComparison() {
        if (!changesData || selectedAgencies.length === 0) return;

        const canvas = document.getElementById('timeline-chart');
        if (!canvas) return;

        const ctx = canvas.getContext('2d');

        const datasets = selectedAgencies.map(agencyId => {
            const agency = changesData.agencies[agencyId];
            if (!agency) return null;

            return {
                label: AGENCY_NAMES[agencyId],
                data: [
                    { x: 'FY2024', y: agency.total_fy2024 / 1e9 },
                    { x: 'FY2025', y: agency.total_fy2025 / 1e9 }
                ],
                borderColor: AGENCY_COLORS[agencyId],
                backgroundColor: AGENCY_COLORS[agencyId],
                tension: 0.1,
                fill: false
            };
        }).filter(d => d !== null);

        // Destroy existing chart
        if (timelineChart) {
            timelineChart.destroy();
        }

        timelineChart = new Chart(ctx, {
            type: 'line',
            data: {
                labels: ['FY2024', 'FY2025'],
                datasets: datasets
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: true,
                        position: 'top'
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        title: {
                            display: true,
                            text: 'Contract Spending (Billions USD)'
                        }
                    }
                }
            }
        });

        // Show the main comparison chart again
        const chartCanvas = document.getElementById('comparison-chart');
        if (chartCanvas) {
            chartCanvas.style.display = 'block';
        }
    }

    // ================================
    // ADVANCED ANALYSIS METHODS
    // ================================

    function renderVarianceAnalysis() {
        const canvas = document.getElementById('comparison-chart');
        if (!canvas || !contractsData) return;

        const cacheKey = `variance_${selectedAgencies.join(',')}_${Date.now() % 300000}`;
        let analysisData = getCachedAnalysis(cacheKey);

        if (!analysisData) {
            // Calculate variance metrics for each agency
            analysisData = selectedAgencies.map(agencyId => {
                const agency = contractsData.agencies[agencyId];
                if (!agency) return null;

                const categorySpending = agency.spending_by_category.map(cat => cat.amount / 1e9);
                const outlierData = identifyOutliers(categorySpending);
                const percentiles = calculatePercentiles(categorySpending);
                const std = calculateStandardDeviation(categorySpending);
                const mean = calculateMean(categorySpending);

                return {
                    agency: agencyId,
                    name: AGENCY_NAMES[agencyId],
                    mean: mean,
                    std: std,
                    cv: std / mean, // Coefficient of variation
                    ...percentiles,
                    outliers: outlierData.filter(d => d.isOutlier),
                    categoryCount: categorySpending.length
                };
            }).filter(d => d !== null);

            setCachedAnalysis(cacheKey, analysisData);
        }

        // Create box plot visualization
        const ctx = canvas.getContext('2d');

        if (comparisonChart) {
            comparisonChart.destroy();
        }

        comparisonChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: analysisData.map(d => d.name),
                datasets: [
                    {
                        label: 'Mean Spending',
                        data: analysisData.map(d => d.mean),
                        backgroundColor: analysisData.map(d => AGENCY_COLORS[d.agency] + '80'),
                        borderColor: analysisData.map(d => AGENCY_COLORS[d.agency]),
                        borderWidth: 2
                    },
                    {
                        label: 'Standard Deviation',
                        data: analysisData.map(d => d.std),
                        backgroundColor: 'rgba(255, 99, 132, 0.3)',
                        borderColor: 'rgba(255, 99, 132, 1)',
                        borderWidth: 1,
                        type: 'line'
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: true },
                    tooltip: {
                        callbacks: {
                            afterBody: function(context) {
                                const dataIndex = context[0].dataIndex;
                                const data = analysisData[dataIndex];
                                return [
                                    `CV: ${data.cv.toFixed(3)}`,
                                    `Q1: $${data.q1.toFixed(1)}B`,
                                    `Median: $${data.median.toFixed(1)}B`,
                                    `Q3: $${data.q3.toFixed(1)}B`,
                                    `Outliers: ${data.outliers.length}`
                                ];
                            }
                        }
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        title: { display: true, text: 'Billions USD' }
                    }
                }
            }
        });

        // Display insights
        displayVarianceInsights(analysisData);
    }

    function renderGrowthPatterns() {
        if (!changesData || selectedAgencies.length === 0) return;

        const canvas = document.getElementById('comparison-chart');
        if (!canvas) return;

        const cacheKey = `growth_${selectedAgencies.join(',')}_${Date.now() % 300000}`;
        let growthData = getCachedAnalysis(cacheKey);

        if (!growthData) {
            growthData = selectedAgencies.map(agencyId => {
                const agency = changesData.agencies[agencyId];
                if (!agency) return null;

                const growth = calculateGrowthRate(agency.total_fy2024, agency.total_fy2025);
                const absoluteChange = agency.total_fy2025 - agency.total_fy2024;

                return {
                    agency: agencyId,
                    name: AGENCY_NAMES[agencyId],
                    fy2024: agency.total_fy2024 / 1e9,
                    fy2025: agency.total_fy2025 / 1e9,
                    growthRate: growth,
                    absoluteChange: absoluteChange / 1e9,
                    growthCategory: growth > HIGH_GROWTH_THRESHOLD ? 'high' :
                                   growth > 0 ? 'moderate' : 'decline'
                };
            }).filter(d => d !== null);

            setCachedAnalysis(cacheKey, growthData);
        }

        const ctx = canvas.getContext('2d');

        if (comparisonChart) {
            comparisonChart.destroy();
        }

        comparisonChart = new Chart(ctx, {
            type: 'scatter',
            data: {
                datasets: [{
                    label: 'Agency Growth Patterns',
                    data: growthData.map(d => ({ x: d.fy2024, y: d.fy2025 })),
                    backgroundColor: growthData.map(d => {
                        const color = AGENCY_COLORS[d.agency];
                        return d.growthCategory === 'high' ? color + '90' :
                               d.growthCategory === 'moderate' ? color + '60' :
                               color + '40';
                    }),
                    borderColor: growthData.map(d => AGENCY_COLORS[d.agency]),
                    borderWidth: 2,
                    pointRadius: 8
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                // TDY.78: hovering anywhere selects the nearest point, so the
                // plot has no dead zones between markers.
                interaction: { mode: 'nearest', intersect: false, axis: 'xy' },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            title: function(context) {
                                const index = context[0].dataIndex;
                                return growthData[index].name;
                            },
                            label: function(context) {
                                const index = context.dataIndex;
                                const data = growthData[index];
                                return [
                                    `FY2024: $${data.fy2024.toFixed(1)}B`,
                                    `FY2025: $${data.fy2025.toFixed(1)}B`,
                                    `Growth: ${(data.growthRate * 100).toFixed(1)}%`,
                                    `Change: $${data.absoluteChange.toFixed(1)}B`
                                ];
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'FY2024 Spending (Billions USD)' },
                        beginAtZero: true
                    },
                    y: {
                        title: { display: true, text: 'FY2025 Spending (Billions USD)' },
                        beginAtZero: true
                    }
                }
            }
        });

        displayGrowthInsights(growthData);
    }

    function renderMarketConcentration() {
        const canvas = document.getElementById('comparison-chart');
        if (!canvas || !contractsData) return;

        const cacheKey = `concentration_${selectedAgencies.join(',')}_${Date.now() % 300000}`;
        let concentrationData = getCachedAnalysis(cacheKey);

        if (!concentrationData) {
            concentrationData = selectedAgencies.map(agencyId => {
                const agency = contractsData.agencies[agencyId];
                if (!agency) return null;

                const totalSpending = agency.spending_by_category.reduce((sum, cat) => sum + cat.amount, 0);
                const marketShares = agency.spending_by_category.map(cat => cat.amount / totalSpending);
                const hhi = calculateHerfindahlIndex(marketShares);

                // Calculate N-firm concentration ratios
                const sortedShares = [...marketShares].sort((a, b) => b - a);
                const cr4 = sortedShares.slice(0, 4).reduce((sum, share) => sum + share, 0);
                const cr8 = sortedShares.slice(0, 8).reduce((sum, share) => sum + share, 0);

                return {
                    agency: agencyId,
                    name: AGENCY_NAMES[agencyId],
                    hhi: hhi,
                    cr4: cr4,
                    cr8: cr8,
                    topCategory: agency.spending_by_category[0],
                    concentrationLevel: hhi > 0.25 ? 'high' : hhi > 0.15 ? 'moderate' : 'low'
                };
            }).filter(d => d !== null);

            setCachedAnalysis(cacheKey, concentrationData);
        }

        const ctx = canvas.getContext('2d');

        if (comparisonChart) {
            comparisonChart.destroy();
        }

        comparisonChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: concentrationData.map(d => d.name),
                datasets: [
                    {
                        label: 'HHI Score',
                        data: concentrationData.map(d => d.hhi),
                        backgroundColor: concentrationData.map(d => AGENCY_COLORS[d.agency] + '80'),
                        borderColor: concentrationData.map(d => AGENCY_COLORS[d.agency]),
                        borderWidth: 2,
                        yAxisID: 'y'
                    },
                    {
                        label: 'Top 4 Concentration',
                        data: concentrationData.map(d => d.cr4 * 100),
                        backgroundColor: 'rgba(255, 206, 86, 0.6)',
                        borderColor: 'rgba(255, 206, 86, 1)',
                        borderWidth: 1,
                        yAxisID: 'y1'
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: true },
                    tooltip: {
                        callbacks: {
                            afterBody: function(context) {
                                const dataIndex = context[0].dataIndex;
                                const data = concentrationData[dataIndex];
                                return [
                                    `Concentration: ${data.concentrationLevel}`,
                                    `Top category: ${data.topCategory.name}`,
                                    `CR8: ${(data.cr8 * 100).toFixed(1)}%`
                                ];
                            }
                        }
                    }
                },
                scales: {
                    y: {
                        type: 'linear',
                        display: true,
                        position: 'left',
                        title: { display: true, text: 'HHI Score' },
                        max: 1
                    },
                    y1: {
                        type: 'linear',
                        display: true,
                        position: 'right',
                        title: { display: true, text: 'CR4 (%)' },
                        max: 100,
                        grid: { drawOnChartArea: false }
                    }
                }
            }
        });

        displayConcentrationInsights(concentrationData);
    }

    function renderDependencyAnalysis() {
        const canvas = document.getElementById('comparison-chart');
        if (!canvas || !contractsData) return;

        // Find shared contractors and analyze dependencies
        const contractorMaps = selectedAgencies.map(agencyId => {
            const agency = contractsData.agencies[agencyId];
            if (!agency) return new Map();

            const map = new Map();
            const totalSpending = agency.top_contractors.reduce((sum, c) => sum + c.amount, 0);
            agency.top_contractors.forEach(contractor => {
                map.set(contractor.name, {
                    amount: contractor.amount,
                    share: contractor.amount / totalSpending,
                    agency: agencyId
                });
            });
            return map;
        });

        // Calculate dependency metrics
        const dependencyData = [];
        const allContractors = new Set();
        contractorMaps.forEach(map => {
            map.forEach((data, name) => allContractors.add(name));
        });

        allContractors.forEach(contractorName => {
            const agencyData = contractorMaps
                .map((map, idx) => ({
                    agency: selectedAgencies[idx],
                    data: map.get(contractorName)
                }))
                .filter(item => item.data);

            if (agencyData.length > 1) {
                const totalRevenue = agencyData.reduce((sum, item) => sum + item.data.amount, 0);
                const maxDependency = Math.max(...agencyData.map(item => item.data.share));

                dependencyData.push({
                    contractor: contractorName,
                    agencies: agencyData,
                    totalRevenue: totalRevenue / 1e9,
                    maxDependency: maxDependency,
                    riskLevel: maxDependency > HIGH_DEPENDENCY_THRESHOLD ? 'high' :
                              maxDependency > 0.15 ? 'medium' : 'low'
                });
            }
        });

        // Sort by total revenue
        dependencyData.sort((a, b) => b.totalRevenue - a.totalRevenue);

        // Display top dependencies as table
        displayDependencyTable(dependencyData.slice(0, 10));

        // Hide main chart for this view
        canvas.style.display = 'none';
    }

    // ================================
    // INSIGHTS DISPLAY FUNCTIONS
    // ================================

    function displayVarianceInsights(data) {
        const container = document.getElementById('insights-panel') || createInsightsPanel();

        const highestCV = data.reduce((max, d) => d.cv > max.cv ? d : max);
        const mostOutliers = data.reduce((max, d) => d.outliers.length > max.outliers.length ? d : max);

        container.innerHTML = `
            <h4>🔍 Variance Analysis Insights</h4>
            <ul>
                <li><strong>Most Variable:</strong> ${highestCV.name} (CV: ${highestCV.cv.toFixed(3)})</li>
                <li><strong>Most Outliers:</strong> ${mostOutliers.name} (${mostOutliers.outliers.length} categories)</li>
                <li><strong>Spending Patterns:</strong> Higher CV indicates more concentrated spending across fewer categories</li>
            </ul>
        `;
    }

    function displayGrowthInsights(data) {
        const container = document.getElementById('insights-panel') || createInsightsPanel();

        const highGrowth = data.filter(d => d.growthCategory === 'high');
        const declining = data.filter(d => d.growthCategory === 'decline');
        const avgGrowth = calculateMean(data.map(d => d.growthRate));

        container.innerHTML = `
            <h4>📈 Growth Patterns Insights</h4>
            <ul>
                <li><strong>High Growth:</strong> ${highGrowth.map(d => d.name).join(', ') || 'None'}</li>
                <li><strong>Declining:</strong> ${declining.map(d => d.name).join(', ') || 'None'}</li>
                <li><strong>Average Growth:</strong> ${(avgGrowth * 100).toFixed(1)}%</li>
            </ul>
        `;
    }

    function displayConcentrationInsights(data) {
        const container = document.getElementById('insights-panel') || createInsightsPanel();

        const highConc = data.filter(d => d.concentrationLevel === 'high');
        const avgHHI = calculateMean(data.map(d => d.hhi));

        container.innerHTML = `
            <h4>🎯 Market Concentration Insights</h4>
            <ul>
                <li><strong>High Concentration:</strong> ${highConc.map(d => d.name).join(', ') || 'None'}</li>
                <li><strong>Average HHI:</strong> ${avgHHI.toFixed(3)} (${avgHHI > 0.25 ? 'High' : avgHHI > 0.15 ? 'Moderate' : 'Low'} concentration)</li>
                <li><strong>Market Structure:</strong> Higher HHI indicates more concentrated spending patterns</li>
            </ul>
        `;
    }

    function displayDependencyTable(dependencies) {
        const container = document.getElementById('shared-contractors-table');
        if (!container) return;

        let html = `
            <div class="insights-panel" style="margin-bottom: 20px;">
                <h4>⚠️ Dependency Analysis Insights</h4>
                <p>High-risk contractors with significant revenue concentration from single agencies:</p>
            </div>
            <table style="width: 100%; font-size: 12px;">
                <thead>
                    <tr style="background: #f3f4f6;">
                        <th style="padding: 8px; text-align: left;">Contractor</th>
                        <th style="padding: 8px; text-align: right;">Total Revenue</th>
                        <th style="padding: 8px; text-align: right;">Max Dependency</th>
                        <th style="padding: 8px; text-align: center;">Risk Level</th>
                    </tr>
                </thead>
                <tbody>
        `;

        dependencies.forEach(dep => {
            const riskColor = dep.riskLevel === 'high' ? '#dc2626' :
                             dep.riskLevel === 'medium' ? '#f59e0b' : '#10b981';

            html += `
                <tr style="border-bottom: 1px solid #e5e7eb;">
                    <td style="padding: 8px;">
                        <div style="font-weight: 500;">${dep.contractor}</div>
                        <div style="font-size: 11px; color: #6b7280;">
                            Agencies: ${dep.agencies.map(a => AGENCY_NAMES[a.agency]).join(', ')}
                        </div>
                    </td>
                    <td style="padding: 8px; text-align: right; font-weight: 500;">
                        $${dep.totalRevenue.toFixed(1)}B
                    </td>
                    <td style="padding: 8px; text-align: right;">
                        ${(dep.maxDependency * 100).toFixed(1)}%
                    </td>
                    <td style="padding: 8px; text-align: center;">
                        <span style="color: ${riskColor}; font-weight: bold;">
                            ${dep.riskLevel.toUpperCase()}
                        </span>
                    </td>
                </tr>
            `;
        });

        html += '</tbody></table>';
        container.innerHTML = html;
    }

    function createInsightsPanel() {
        const existingPanel = document.getElementById('insights-panel');
        if (existingPanel) return existingPanel;

        const panel = document.createElement('div');
        panel.id = 'insights-panel';
        panel.style.cssText = `
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 8px;
            padding: 16px;
            margin: 16px 0;
            font-size: 14px;
        `;

        const chartContainer = document.getElementById('comparison-chart').parentElement;
        chartContainer.insertBefore(panel, chartContainer.firstChild);

        return panel;
    }

    // Export functions for use by contract-display.js
    window.AgencyComparison = {
        init: init,
        showComparisonView: showComparisonView,
        hideComparisonView: hideComparisonView,
        renderComparison: renderComparison,
        clearAnalysisCache: clearAnalysisCache
    };

    // Initialize when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();