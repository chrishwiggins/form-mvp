/**
 * Integration layer for enhanced contractor trends analysis
 *
 * Hooks into existing contract display system to show enhanced analysis
 * when comparison view is activated.
 */

(function() {
    'use strict';

    let trendsAnalyzer = null;
    let enhancedContainer = null;

    // Initialize when DOM is ready
    document.addEventListener('DOMContentLoaded', function() {
        if (window.ContractorTrendsAnalyzer) {
            trendsAnalyzer = new ContractorTrendsAnalyzer();
            enhancedContainer = document.getElementById('enhanced-trends-container');

            console.log('Contractor trends integration initialized');

            // Hook into view toggle clicks
            setupViewToggleHooks();

            // Hook into contractor data updates
            setupDataUpdateHooks();
        }
    });

    function setupViewToggleHooks() {
        // Listen for clicks on contract toggle buttons
        document.addEventListener('click', function(event) {
            if (event.target && event.target.classList.contains('contract-toggle')) {
                const view = event.target.dataset.view;
                handleViewToggle(view);
            }
        });
    }

    function handleViewToggle(view) {
        if (!trendsAnalyzer || !enhancedContainer) return;

        if (view === 'changes') {
            // Show enhanced trends for comparison view
            enhancedContainer.style.display = 'block';

            // Wait for contractor table to render, then enhance it
            setTimeout(() => {
                enhanceContractorTable();
            }, 1500);

        } else {
            // Hide enhanced trends for other views
            enhancedContainer.style.display = 'none';
        }
    }

    function setupDataUpdateHooks() {
        // Hook into global contractor data updates
        // This gets called when contractor data is loaded/updated
        window.onContractorDataUpdated = function(agencyId, contractorData, isComparison) {
            if (isComparison && contractorData && contractorData.length > 0) {
                setTimeout(() => {
                    showEnhancedAnalysis(agencyId, contractorData);
                }, 2000);
            }
        };
    }

    function enhanceContractorTable() {
        // Try to extract contractor data from the existing table
        const contractorTable = document.querySelector('#top-contractors-container table');
        if (!contractorTable) {
            console.log('Contractor table not found for enhancement');
            return;
        }

        // Look for comparison data in the table
        const rows = contractorTable.querySelectorAll('tbody tr');
        const contractorData = [];

        rows.forEach(row => {
            const cells = row.querySelectorAll('td');
            if (cells.length >= 4) {
                const name = cells[0]?.textContent?.trim();
                const fy2025Text = cells[1]?.textContent?.trim();
                const fy2024Text = cells[2]?.textContent?.trim();
                const changeText = cells[3]?.textContent?.trim();

                if (name && fy2025Text && fy2024Text) {
                    // Parse monetary amounts (remove $ and convert to numbers)
                    const fy2025 = parseMonetaryAmount(fy2025Text);
                    const fy2024 = parseMonetaryAmount(fy2024Text);
                    const change = fy2025 - fy2024;
                    const changePct = fy2024 > 0 ? ((change / fy2024) * 100) : 0;

                    contractorData.push({
                        name: name,
                        fy2025: fy2025,
                        fy2024: fy2024,
                        change: change,
                        change_pct: changePct
                    });
                }
            }
        });

        if (contractorData.length > 0) {
            console.log(`Extracted ${contractorData.length} contractors for enhanced analysis`);
            showEnhancedAnalysis('current-agency', contractorData);
        }
    }

    function parseMonetaryAmount(text) {
        if (!text) return 0;

        // Remove $ and commas, handle B/M/K suffixes
        let cleaned = text.replace(/[$,]/g, '');
        let multiplier = 1;

        if (cleaned.includes('B')) {
            multiplier = 1e9;
            cleaned = cleaned.replace('B', '');
        } else if (cleaned.includes('M')) {
            multiplier = 1e6;
            cleaned = cleaned.replace('M', '');
        } else if (cleaned.includes('K')) {
            multiplier = 1e3;
            cleaned = cleaned.replace('K', '');
        }

        const number = parseFloat(cleaned);
        return isNaN(number) ? 0 : number * multiplier;
    }

    function showEnhancedAnalysis(agencyId, contractorData) {
        if (!trendsAnalyzer || !enhancedContainer) return;

        console.log('Generating enhanced contractor trends analysis...');

        try {
            // Analyze trends
            const analysis = trendsAnalyzer.analyzeTrends(contractorData);
            if (!analysis) return;

            // Generate enhanced HTML
            const html = generateEnhancedAnalysisHTML(agencyId, analysis);
            enhancedContainer.innerHTML = html;

            // Add data quality indicators if available
            if (window.DataQualityMonitor) {
                addDataQualityIndicators();
            }

            console.log('Enhanced contractor trends analysis displayed');

        } catch (error) {
            console.error('Error generating enhanced analysis:', error);
            enhancedContainer.innerHTML = `
                <div style="padding: 16px; background: #fff3cd; border: 1px solid #ffeaa7; border-radius: 4px; margin: 16px 0;">
                    <strong>Enhanced Analysis Unavailable</strong><br>
                    <span style="font-size: 13px; color: #856404;">Error generating trend analysis: ${error.message}</span>
                </div>
            `;
        }
    }

    function generateEnhancedAnalysisHTML(agencyId, analysis) {
        const { patterns, summary, insights } = analysis;

        let html = `
            <div class="enhanced-trends-analysis" style="background: white; border-radius: 8px; padding: 20px; margin-top: 16px; border: 1px solid #e5e7eb;">
                <h4 style="margin-bottom: 16px; color: #374151;">📊 Enhanced Contractor Analysis</h4>

                <div class="trends-summary" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; margin-bottom: 20px;">
                    <div class="trend-metric" style="text-align: center; padding: 12px; background: #f9fafb; border-radius: 6px;">
                        <div style="font-size: 24px; font-weight: 600; color: #22c55e;">${summary.growing}</div>
                        <div style="font-size: 12px; color: #6b7280;">Growing</div>
                    </div>
                    <div class="trend-metric" style="text-align: center; padding: 12px; background: #f9fafb; border-radius: 6px;">
                        <div style="font-size: 24px; font-weight: 600; color: #ef4444;">${summary.declining}</div>
                        <div style="font-size: 12px; color: #6b7280;">Declining</div>
                    </div>
                    <div class="trend-metric" style="text-align: center; padding: 12px; background: #f9fafb; border-radius: 6px;">
                        <div style="font-size: 24px; font-weight: 600; color: #3b82f6;">${summary.new_contractors}</div>
                        <div style="font-size: 12px; color: #6b7280;">New</div>
                    </div>
                    <div class="trend-metric" style="text-align: center; padding: 12px; background: #f9fafb; border-radius: 6px;">
                        <div style="font-size: 24px; font-weight: 600; color: #6b7280;">${summary.stable}</div>
                        <div style="font-size: 12px; color: #6b7280;">Stable</div>
                    </div>
                    <div class="trend-metric" style="text-align: center; padding: 12px; background: #f9fafb; border-radius: 6px;">
                        <div style="font-size: 18px; font-weight: 600; color: #374151;">${summary.turnover_rate}%</div>
                        <div style="font-size: 12px; color: #6b7280;">Turnover</div>
                    </div>
                </div>
        `;

        // Add insights section
        if (insights && insights.length > 0) {
            html += `
                <div class="trend-insights" style="margin-bottom: 20px;">
                    <h5 style="margin-bottom: 12px; color: #374151;">🔍 Key Insights</h5>
                    <div style="space-y: 8px;">
            `;

            insights.forEach(insight => {
                const severity = insight.severity || 'medium';
                const severityColors = {
                    'high': '#fecaca', // red-200
                    'medium': '#fed7aa', // orange-200
                    'low': '#bbf7d0' // green-200
                };

                html += `
                    <div style="padding: 10px; background: ${severityColors[severity]}; border-radius: 6px; margin-bottom: 8px;">
                        <div style="font-size: 13px; font-weight: 500; margin-bottom: 4px;">${insight.message}</div>
                        ${insight.contractors ? `<div style="font-size: 11px; color: #6b7280;">Top examples: ${insight.contractors.slice(0, 2).map(c => c.name).join(', ')}</div>` : ''}
                    </div>
                `;
            });

            html += `</div></div>`;
        }

        // Add top movers section
        html += `
            <div class="top-movers" style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px;">
                <div>
                    <h5 style="margin-bottom: 8px; color: #22c55e;">📈 Top Gainers</h5>
                    <div style="font-size: 12px; background: #f0fdf4; padding: 8px; border-radius: 4px; max-height: 120px; overflow-y: auto;">
        `;

        patterns.trending_up.slice(0, 5).forEach(contractor => {
            const changePct = contractor.change_pct || 0;
            html += `
                <div style="margin-bottom: 4px;">
                    <strong>${contractor.name}</strong><br>
                    <span style="color: #22c55e;">+${changePct.toFixed(1)}%</span>
                </div>
            `;
        });

        html += `
                    </div>
                </div>
                <div>
                    <h5 style="margin-bottom: 8px; color: #ef4444;">📉 Top Decliners</h5>
                    <div style="font-size: 12px; background: #fef2f2; padding: 8px; border-radius: 4px; max-height: 120px; overflow-y: auto;">
        `;

        patterns.trending_down.slice(0, 5).forEach(contractor => {
            const changePct = contractor.change_pct || 0;
            html += `
                <div style="margin-bottom: 4px;">
                    <strong>${contractor.name}</strong><br>
                    <span style="color: #ef4444;">${changePct.toFixed(1)}%</span>
                </div>
            `;
        });

        html += `
                    </div>
                </div>
            </div>
            </div>
        `;

        return html;
    }

    function addDataQualityIndicators() {
        // Add quality indicators for contractor data
        if (window.DataQualityMonitor && trendsAnalyzer) {
            const indicator = window.DataQualityMonitor.createQualityIndicator('usaspending_contracts');
            if (indicator) {
                const header = enhancedContainer.querySelector('h4');
                if (header) {
                    header.appendChild(indicator);
                }
            }
        }
    }

    // Export for debugging
    window.ContractorTrendsIntegration = {
        enhanceContractorTable,
        showEnhancedAnalysis,
        handleViewToggle
    };

})();