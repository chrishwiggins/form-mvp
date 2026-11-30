/**
 * Enhanced Contractor Year-over-Year Analysis
 *
 * Provides advanced trend analysis, pattern detection, and comparative insights
 * for contractor spending across fiscal years.
 */

(function() {
    'use strict';

    class ContractorTrendsAnalyzer {
        constructor() {
            this.trendData = new Map();
            this.patterns = {
                trending_up: [],
                trending_down: [],
                volatile: [],
                new_entrants: [],
                exits: [],
                stable: []
            };
        }

        /**
         * Analyze contractor trends across FY2024 and FY2025
         */
        analyzeTrends(contractorData) {
            if (!contractorData || !contractorData.length) return null;

            // Clear previous analysis
            this.trendData.clear();
            Object.keys(this.patterns).forEach(key => this.patterns[key] = []);

            // Process each contractor
            contractorData.forEach(contractor => {
                const analysis = this.analyzeContractor(contractor);
                this.trendData.set(contractor.name, analysis);
                this.categorizeContractor(contractor, analysis);
            });

            return {
                patterns: this.patterns,
                summary: this.generateSummary(),
                insights: this.generateInsights()
            };
        }

        analyzeContractor(contractor) {
            const analysis = {
                name: contractor.name,
                fy2024: contractor.fy2024 || 0,
                fy2025: contractor.fy2025 || 0,
                change: contractor.change || 0,
                changePct: contractor.change_pct || 0
            };

            // Trend classification
            analysis.trend = this.classifyTrend(analysis);

            // Volatility score (higher = more volatile)
            analysis.volatility = this.calculateVolatility(analysis);

            // Market position analysis
            analysis.marketPosition = this.analyzeMarketPosition(analysis);

            // Risk assessment
            analysis.riskScore = this.calculateRiskScore(analysis);

            // Business relationship strength
            analysis.relationshipStrength = this.assessRelationshipStrength(analysis);

            return analysis;
        }

        classifyTrend(analysis) {
            const { fy2024, fy2025, changePct } = analysis;

            // New contractor
            if (fy2024 === 0 && fy2025 > 0) {
                return { type: 'new_entrant', confidence: 1.0 };
            }

            // Lost contractor
            if (fy2024 > 0 && fy2025 === 0) {
                return { type: 'exit', confidence: 1.0 };
            }

            // No change
            if (Math.abs(changePct) < 5) {
                return { type: 'stable', confidence: 0.8 };
            }

            // Significant changes
            const absPct = Math.abs(changePct);
            let confidence = Math.min(absPct / 50, 1.0); // Scale confidence with magnitude

            if (changePct > 50) {
                return { type: 'major_growth', confidence };
            } else if (changePct > 20) {
                return { type: 'strong_growth', confidence };
            } else if (changePct > 5) {
                return { type: 'moderate_growth', confidence };
            } else if (changePct < -50) {
                return { type: 'major_decline', confidence };
            } else if (changePct < -20) {
                return { type: 'strong_decline', confidence };
            } else {
                return { type: 'moderate_decline', confidence };
            }
        }

        calculateVolatility(analysis) {
            const { fy2024, fy2025, changePct } = analysis;
            const avgSpending = (fy2024 + fy2025) / 2;

            if (avgSpending === 0) return 0;

            // Volatility based on percentage change magnitude and absolute amounts
            const pctVolatility = Math.abs(changePct) / 100;
            const amountVolatility = Math.abs(analysis.change) / avgSpending;

            return Math.min(pctVolatility * amountVolatility, 1.0);
        }

        analyzeMarketPosition(analysis) {
            const { fy2025, trend } = analysis;

            // Size categories (based on FY2025 spending)
            let sizeCategory;
            if (fy2025 > 100000000) { // $100M+
                sizeCategory = 'major';
            } else if (fy2025 > 10000000) { // $10M+
                sizeCategory = 'significant';
            } else if (fy2025 > 1000000) { // $1M+
                sizeCategory = 'moderate';
            } else {
                sizeCategory = 'small';
            }

            return {
                size: sizeCategory,
                trendDirection: trend.type.includes('growth') ? 'expanding' :
                              trend.type.includes('decline') ? 'contracting' : 'stable'
            };
        }

        calculateRiskScore(analysis) {
            let risk = 0;

            // Volatility risk
            risk += analysis.volatility * 0.3;

            // Concentration risk (large contracts)
            if (analysis.fy2025 > 50000000) risk += 0.2; // Major contracts

            // Trend reversal risk
            if (analysis.trend.type.includes('decline') && analysis.fy2024 > 0) {
                risk += 0.3;
            }

            // New contractor risk
            if (analysis.trend.type === 'new_entrant') {
                risk += 0.4;
            }

            return Math.min(risk, 1.0);
        }

        assessRelationshipStrength(analysis) {
            const { fy2024, fy2025, trend } = analysis;

            // Multi-year presence indicates stronger relationship
            const continuity = fy2024 > 0 && fy2025 > 0 ? 0.5 : 0;

            // Growth indicates strengthening relationship
            const growthFactor = trend.type.includes('growth') ? 0.3 :
                               trend.type === 'stable' ? 0.2 : 0;

            // Size indicates importance
            const sizeFactor = Math.min(fy2025 / 10000000, 0.2); // Scale up to 0.2 for $10M+

            return Math.min(continuity + growthFactor + sizeFactor, 1.0);
        }

        categorizeContractor(contractor, analysis) {
            const { trend, volatility, riskScore } = analysis;

            switch (trend.type) {
                case 'new_entrant':
                    this.patterns.new_entrants.push(contractor);
                    break;
                case 'exit':
                    this.patterns.exits.push(contractor);
                    break;
                case 'major_growth':
                case 'strong_growth':
                    this.patterns.trending_up.push(contractor);
                    break;
                case 'major_decline':
                case 'strong_decline':
                    this.patterns.trending_down.push(contractor);
                    break;
                case 'stable':
                    this.patterns.stable.push(contractor);
                    break;
                default:
                    // Moderate changes - categorize by volatility
                    if (volatility > 0.5) {
                        this.patterns.volatile.push(contractor);
                    } else {
                        this.patterns.stable.push(contractor);
                    }
            }
        }

        generateSummary() {
            const total = this.trendData.size;

            return {
                total_contractors: total,
                new_contractors: this.patterns.new_entrants.length,
                lost_contractors: this.patterns.exits.length,
                growing: this.patterns.trending_up.length,
                declining: this.patterns.trending_down.length,
                stable: this.patterns.stable.length,
                volatile: this.patterns.volatile.length,
                turnover_rate: ((this.patterns.new_entrants.length + this.patterns.exits.length) / total * 100).toFixed(1),
                growth_rate: (this.patterns.trending_up.length / total * 100).toFixed(1)
            };
        }

        generateInsights() {
            const insights = [];

            // Market concentration insights
            const majorGrowers = this.patterns.trending_up.filter(c => c.fy2025 > 10000000);
            if (majorGrowers.length > 0) {
                insights.push({
                    type: 'market_concentration',
                    message: `${majorGrowers.length} major contractors ($10M+) are experiencing significant growth`,
                    severity: 'medium',
                    contractors: majorGrowers.slice(0, 3) // Top 3
                });
            }

            // New entrant analysis
            const significantNewEntrants = this.patterns.new_entrants.filter(c => c.fy2025 > 5000000);
            if (significantNewEntrants.length > 0) {
                insights.push({
                    type: 'market_entry',
                    message: `${significantNewEntrants.length} significant new contractors (>$5M) entered the market`,
                    severity: 'high',
                    contractors: significantNewEntrants.slice(0, 3)
                });
            }

            // Volatility warning
            const highVolatility = this.patterns.volatile.filter(c => {
                const analysis = this.trendData.get(c.name);
                return analysis && analysis.volatility > 0.7;
            });
            if (highVolatility.length > 0) {
                insights.push({
                    type: 'volatility_warning',
                    message: `${highVolatility.length} contractors show high volatility patterns`,
                    severity: 'medium',
                    contractors: highVolatility.slice(0, 3)
                });
            }

            // Exit analysis
            const majorExits = this.patterns.exits.filter(c => c.fy2024 > 5000000);
            if (majorExits.length > 0) {
                insights.push({
                    type: 'market_exit',
                    message: `${majorExits.length} significant contractors (>$5M) exited the market`,
                    severity: 'high',
                    contractors: majorExits.slice(0, 3)
                });
            }

            return insights;
        }

        /**
         * Generate enhanced contractor table with trend indicators
         */
        renderEnhancedTable(contractorData, containerId) {
            const analysis = this.analyzeTrends(contractorData);
            if (!analysis) return;

            const container = document.getElementById(containerId);
            if (!container) return;

            // Create enhanced table HTML
            let html = `
                <div class="trend-analysis-header" style="margin-bottom: 16px;">
                    <h4 style="margin-bottom: 8px;">Contractor Trend Analysis (FY2024 → FY2025)</h4>
                    <div class="trend-summary" style="display: flex; gap: 12px; font-size: 12px;">
                        <span class="trend-stat">📈 Growing: ${analysis.summary.growing}</span>
                        <span class="trend-stat">📉 Declining: ${analysis.summary.declining}</span>
                        <span class="trend-stat">🆕 New: ${analysis.summary.new_contractors}</span>
                        <span class="trend-stat">📊 Stable: ${analysis.summary.stable}</span>
                    </div>
                </div>

                <div class="enhanced-contractor-table" style="max-height: 400px; overflow-y: auto;">
                    <table style="width: 100%; font-size: 12px;">
                        <thead style="position: sticky; top: 0; background: white;">
                            <tr style="border-bottom: 1px solid #ddd;">
                                <th style="text-align: left; padding: 8px;">Contractor</th>
                                <th style="text-align: right; padding: 8px;">FY2025</th>
                                <th style="text-align: right; padding: 8px;">Change</th>
                                <th style="text-align: center; padding: 8px;">Trend</th>
                                <th style="text-align: center; padding: 8px;">Risk</th>
                            </tr>
                        </thead>
                        <tbody>
            `;

            // Sort by FY2025 amount descending
            const sortedContractors = contractorData.sort((a, b) => (b.fy2025 || 0) - (a.fy2025 || 0));

            sortedContractors.forEach(contractor => {
                const trendAnalysis = this.trendData.get(contractor.name);
                if (!trendAnalysis) return;

                const trendIcon = this.getTrendIcon(trendAnalysis.trend.type);
                const riskColor = this.getRiskColor(trendAnalysis.riskScore);

                html += `
                    <tr style="border-bottom: 1px solid #eee;">
                        <td style="padding: 6px; max-width: 200px; overflow: hidden; text-overflow: ellipsis;">
                            ${contractor.name}
                        </td>
                        <td style="padding: 6px; text-align: right; font-family: JetBrains Mono, ui-monospace, Menlo, monospace;">
                            ${this.formatAmount(contractor.fy2025 || 0)}
                        </td>
                        <td style="padding: 6px; text-align: right; font-family: JetBrains Mono, ui-monospace, Menlo, monospace; color: ${contractor.change >= 0 ? 'green' : 'red'};">
                            ${contractor.change >= 0 ? '+' : ''}${this.formatAmount(contractor.change || 0)}
                            <br><span style="font-size: 10px;">(${contractor.change_pct?.toFixed(1) || '0'}%)</span>
                        </td>
                        <td style="padding: 6px; text-align: center;">
                            <span title="${this.getTrendDescription(trendAnalysis.trend)}">${trendIcon}</span>
                        </td>
                        <td style="padding: 6px; text-align: center;">
                            <div style="width: 12px; height: 12px; border-radius: 50%; background: ${riskColor}; margin: 0 auto;"
                                 title="Risk Score: ${(trendAnalysis.riskScore * 100).toFixed(0)}%"></div>
                        </td>
                    </tr>
                `;
            });

            html += `
                        </tbody>
                    </table>
                </div>
            `;

            // Add insights section
            if (analysis.insights.length > 0) {
                html += `
                    <div class="trend-insights" style="margin-top: 16px; padding: 12px; background: #f8f9fa; border-radius: 6px;">
                        <h5 style="margin-bottom: 8px;">Key Insights</h5>
                `;

                analysis.insights.forEach(insight => {
                    const icon = insight.severity === 'high' ? '⚠️' : '📊';
                    html += `
                        <div style="margin-bottom: 6px; font-size: 13px;">
                            ${icon} ${insight.message}
                        </div>
                    `;
                });

                html += `</div>`;
            }

            container.innerHTML = html;
        }

        getTrendIcon(trendType) {
            const icons = {
                'new_entrant': '🆕',
                'exit': '🚪',
                'major_growth': '🚀',
                'strong_growth': '📈',
                'moderate_growth': '↗️',
                'stable': '➡️',
                'moderate_decline': '↘️',
                'strong_decline': '📉',
                'major_decline': '⚠️'
            };
            return icons[trendType] || '❓';
        }

        getTrendDescription(trend) {
            const descriptions = {
                'new_entrant': 'New contractor in FY2025',
                'exit': 'Contractor exited in FY2025',
                'major_growth': 'Major growth (>50%)',
                'strong_growth': 'Strong growth (20-50%)',
                'moderate_growth': 'Moderate growth (5-20%)',
                'stable': 'Stable (<5% change)',
                'moderate_decline': 'Moderate decline (5-20%)',
                'strong_decline': 'Strong decline (20-50%)',
                'major_decline': 'Major decline (>50%)'
            };
            return descriptions[trend.type] || 'Unknown trend';
        }

        getRiskColor(riskScore) {
            if (riskScore > 0.7) return '#ef4444'; // High risk - red
            if (riskScore > 0.4) return '#f59e0b'; // Medium risk - orange
            return '#22c55e'; // Low risk - green
        }

        formatAmount(amount) {
            if (amount >= 1e9) return '$' + (amount / 1e9).toFixed(1) + 'B';
            if (amount >= 1e6) return '$' + (amount / 1e6).toFixed(1) + 'M';
            if (amount >= 1e3) return '$' + (amount / 1e3).toFixed(0) + 'K';
            return '$' + amount.toFixed(0);
        }
    }

    // Export to global scope
    window.ContractorTrendsAnalyzer = ContractorTrendsAnalyzer;

})();