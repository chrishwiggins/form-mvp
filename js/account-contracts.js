/**
 * Account-level contract spending display.
 * Shows spending by PSC category for each federal account (TAS code),
 * cross-referenced with CBJ appropriation accounts.
 *
 * Reads data/usaspending_by_account.json and data/cbj_appropriations.json.
 */
(function() {
    'use strict';

    var accountData = null;
    var cbjData = null;
    var accountChart = null;
    var currentAccount = null;
    var currentFY = '2025';

    var ACCOUNT_COLORS = {
        diplomatic_programs: '#1e40af',
        embassy_security: '#047857',
        educational_cultural: '#7c3aed',
        contributions_international_orgs: '#b45309',
        international_peacekeeping: '#0369a1',
        inspector_general: '#be123c',
        ned: '#4338ca',
        capital_investment: '#0f766e'
    };

    function formatAmount(val) {
        if (val === null || val === undefined) return 'N/A';
        var abs = Math.abs(val);
        if (abs >= 1e9) return '$' + (val / 1e9).toFixed(2) + 'B';
        if (abs >= 1e6) return '$' + (val / 1e6).toFixed(1) + 'M';
        if (abs >= 1e3) return '$' + (val / 1e3).toFixed(0) + 'K';
        return '$' + val.toLocaleString();
    }

    function escapeHtml(str) {
        var div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    function truncate(str, len) {
        if (!str) return '';
        return str.length > len ? str.substring(0, len) + '...' : str;
    }

    function init() {
        Promise.all([
            fetch('data/usaspending_by_account.json').then(function(r) { return r.json(); }),
            fetch('data/cbj_appropriations.json').then(function(r) { return r.json(); })
        ]).then(function(results) {
            accountData = results[0];
            cbjData = results[1];
            populateAccountSelector();
            renderOverviewTable();
            wireEvents();
            // Default to diplomatic_programs
            var select = document.getElementById('account-select');
            if (select && select.options.length > 1) {
                select.value = 'diplomatic_programs';
                currentAccount = 'diplomatic_programs';
                renderAccountChart('diplomatic_programs');
            }
        }).catch(function(e) {
            console.error('Failed to load account data:', e);
        });
    }

    function populateAccountSelector() {
        var select = document.getElementById('account-select');
        if (!select || !accountData) return;

        var state = accountData.agencies && accountData.agencies.state;
        if (!state) return;
        var accounts = state.accounts || {};

        // Sort by FY2025 total (descending), then FY2024
        var sorted = [];
        for (var key in accounts) {
            var acct = accounts[key];
            var total25 = (acct.fiscal_years && acct.fiscal_years['2025'] && acct.fiscal_years['2025'].total_obligated) || 0;
            var total24 = (acct.fiscal_years && acct.fiscal_years['2024'] && acct.fiscal_years['2024'].total_obligated) || 0;
            sorted.push({ key: key, name: acct.name, total: total25 || total24 });
        }
        sorted.sort(function(a, b) { return b.total - a.total; });

        sorted.forEach(function(item) {
            var opt = document.createElement('option');
            opt.value = item.key;
            opt.textContent = item.name + ' (' + formatAmount(item.total) + ')';
            select.appendChild(opt);
        });
    }

    function wireEvents() {
        var select = document.getElementById('account-select');
        if (select) {
            select.addEventListener('change', function() {
                if (this.value) {
                    currentAccount = this.value;
                    renderAccountChart(this.value);
                }
            });
        }

        var toggleBtns = document.querySelectorAll('.account-toggle');
        toggleBtns.forEach(function(btn) {
            btn.addEventListener('click', function() {
                toggleBtns.forEach(function(b) {
                    b.style.background = 'transparent';
                    b.style.color = '#374151';
                });
                btn.style.background = '#1e40af';
                btn.style.color = 'white';
                currentFY = btn.getAttribute('data-view');
                renderOverviewTable();
                if (currentAccount) renderAccountChart(currentAccount);
            });
        });
    }

    function renderOverviewTable() {
        var container = document.getElementById('account-overview-container');
        if (!container || !accountData) return;

        var state = accountData.agencies && accountData.agencies.state;
        if (!state) return;
        var accounts = state.accounts || {};
        var cbjAccounts = cbjData && cbjData.accounts || {};

        var fy = currentFY;
        var otherFY = fy === '2025' ? '2024' : '2025';
        var fyShort = fy.slice(2);
        var otherFYShort = otherFY.slice(2);

        var rows = [];
        for (var key in accounts) {
            var acct = accounts[key];
            var fyData = acct.fiscal_years && acct.fiscal_years[fy] || {};
            var otherData = acct.fiscal_years && acct.fiscal_years[otherFY] || {};

            // Get CBJ appropriated amount for selected FY (in thousands -> dollars)
            var cbjKey = acct.cbj_key;
            var cbjApprop = null;
            if (cbjAccounts[cbjKey] && cbjAccounts[cbjKey].fiscal_years && cbjAccounts[cbjKey].fiscal_years[fy]) {
                cbjApprop = cbjAccounts[cbjKey].fiscal_years[fy] * 1000; // CBJ is in thousands
            }

            rows.push({
                key: key,
                name: acct.name,
                tas: acct.tas_code,
                obligated: fyData.total_obligated,
                obligated_other: otherData.total_obligated,
                appropriated: cbjApprop,
                categories: (fyData.categories || []).length,
            });
        }
        rows.sort(function(a, b) { return (b.obligated || b.obligated_other || 0) - (a.obligated || a.obligated_other || 0); });

        var html = '<table style="width: 100%; border-collapse: collapse; font-size: 13px;">';
        html += '<thead><tr style="border-bottom: 2px solid #e5e7eb;">';
        html += '<th style="text-align: left; padding: 8px; font-weight: 600; color: #374151;">Account</th>';
        html += '<th style="text-align: left; padding: 8px; font-weight: 600; color: #374151;">TAS</th>';
        html += '<th style="text-align: right; padding: 8px; font-weight: 600; color: #374151;">Appropriated (FY' + fyShort + ')</th>';
        html += '<th style="text-align: right; padding: 8px; font-weight: 600; color: #374151;">Obligated (FY' + fyShort + ')</th>';
        html += '<th style="text-align: right; padding: 8px; font-weight: 600; color: #374151;">Obligated (FY' + otherFYShort + ')</th>';
        html += '<th style="text-align: right; padding: 8px; font-weight: 600; color: #374151;">Categories</th>';
        html += '</tr></thead><tbody>';

        rows.forEach(function(row, idx) {
            var bg = idx % 2 === 0 ? '#ffffff' : '#f9fafb';

            // Obligation rate
            var obRate = '';
            if (row.appropriated && row.obligated) {
                var pct = (row.obligated / row.appropriated * 100).toFixed(0);
                obRate = ' (' + pct + '%)';
            }

            html += '<tr style="background: ' + bg + '; border-bottom: 1px solid #f3f4f6; cursor: pointer;" onclick="document.getElementById(\'account-select\').value=\'' + row.key + '\'; document.getElementById(\'account-select\').dispatchEvent(new Event(\'change\'));">';
            html += '<td style="padding: 8px; font-weight: 500;">' + escapeHtml(truncate(row.name, 45)) + '</td>';
            html += '<td style="padding: 8px; color: #6b7280; font-family: JetBrains Mono, ui-monospace, Menlo, monospace; font-size: 12px;">' + row.tas + '</td>';
            html += '<td style="padding: 8px; text-align: right; font-variant-numeric: tabular-nums;">' + formatAmount(row.appropriated) + '</td>';
            html += '<td style="padding: 8px; text-align: right; font-variant-numeric: tabular-nums; font-weight: 500;">' + formatAmount(row.obligated) + obRate + '</td>';
            html += '<td style="padding: 8px; text-align: right; font-variant-numeric: tabular-nums;">' + formatAmount(row.obligated_other) + '</td>';
            html += '<td style="padding: 8px; text-align: right;">' + (row.categories || '0') + '</td>';
            html += '</tr>';
        });

        html += '</tbody></table>';
        container.innerHTML = html;

        // Update summary line
        var summaryEl = document.getElementById('account-summary');
        if (summaryEl) {
            var totalOb = 0;
            var contractAccts = 0;
            var grantAccts = 0;
            rows.forEach(function(r) {
                if (r.obligated) totalOb += r.obligated;
                if (r.categories > 0) contractAccts++;
                else grantAccts++;
            });
            summaryEl.textContent = rows.length + ' accounts tracked, '
                + formatAmount(totalOb) + ' total obligated in FY' + fyShort
                + '. ' + contractAccts + ' use contracts, '
                + grantAccts + ' use grants/transfers.';
        }
    }

    function renderAccountChart(accountKey) {
        var canvas = document.getElementById('account-chart');
        if (!canvas || typeof Chart === 'undefined' || !accountData) return;

        var state = accountData.agencies && accountData.agencies.state;
        if (!state) return;
        var acct = state.accounts && state.accounts[accountKey];
        if (!acct) return;

        var fyData = acct.fiscal_years && acct.fiscal_years[currentFY];
        if (!fyData || !fyData.categories || fyData.categories.length === 0) {
            if (accountChart) accountChart.destroy();
            accountChart = null;
            var ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.font = '14px sans-serif';
            ctx.fillStyle = '#6b7280';
            ctx.textAlign = 'center';
            ctx.fillText('No contract category data for this account in FY' + currentFY, canvas.width / 2, canvas.height / 2);
            ctx.font = '12px sans-serif';
            ctx.fillText('(This account may use grants/transfers rather than contracts)', canvas.width / 2, canvas.height / 2 + 24);
            return;
        }

        var categories = fyData.categories.slice(0, 15); // Top 15
        var labels = categories.map(function(c) { return truncate(c.name || 'Unknown', 35); });
        var values = categories.map(function(c) { return c.amount || 0; });
        var color = ACCOUNT_COLORS[accountKey] || '#1e40af';

        // Update title
        var titleEl = document.getElementById('account-chart-title');
        if (titleEl) {
            titleEl.textContent = acct.name + ' (FY' + currentFY + ')';
        }

        if (accountChart) accountChart.destroy();
        accountChart = new Chart(canvas.getContext('2d'), {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Obligated',
                    data: values,
                    backgroundColor: color + 'cc',
                    borderColor: color,
                    borderWidth: 1,
                }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: function(ctx) {
                                return formatAmount(ctx.raw);
                            },
                            afterLabel: function(ctx) {
                                var cat = categories[ctx.dataIndex];
                                return cat.code ? 'PSC: ' + cat.code : '';
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: {
                            font: { size: 10 },
                            callback: function(v) { return formatAmount(v); }
                        }
                    },
                    y: {
                        ticks: { font: { size: 10 } }
                    }
                }
            }
        });
    }

    document.addEventListener('DOMContentLoaded', init);
})();
