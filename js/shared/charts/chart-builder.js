/**
 * Chart Builder Utility
 * Reusable Chart.js patterns for consistent visualizations
 */

import { CHART_COLORS, COLOR_PALETTES, DEFAULT_CHART_CONFIG, ANIMATION } from '../utils/constants.js';
import { formatCurrency, formatPercentage, formatNumber } from '../utils/data-formatters.js';

/**
 * Chart Builder class for creating consistent Chart.js configurations
 */
export class ChartBuilder {
  constructor(canvasId) {
    this.canvasId = canvasId;
    this.canvas = document.getElementById(canvasId);
    this.chart = null;
  }

  /**
   * Destroy existing chart if it exists
   */
  destroy() {
    if (this.chart) {
      this.chart.destroy();
      this.chart = null;
    }
  }

  /**
   * Create a bar chart
   */
  barChart(data, options = {}) {
    this.destroy();

    const config = {
      type: 'bar',
      data: {
        labels: data.labels || data.map(d => d.label),
        datasets: [{
          label: options.label || 'Data',
          data: data.values || data.map(d => d.value),
          backgroundColor: options.color || CHART_COLORS.primary,
          borderColor: options.borderColor || CHART_COLORS.dark,
          borderWidth: options.borderWidth || 1,
          ...options.dataset
        }]
      },
      options: {
        ...DEFAULT_CHART_CONFIG,
        scales: {
          y: {
            beginAtZero: true,
            ticks: {
              callback: options.formatY || ((value) => formatNumber(value))
            }
          },
          x: {
            ticks: {
              maxRotation: options.maxRotation || 45
            }
          }
        },
        plugins: {
          ...DEFAULT_CHART_CONFIG.plugins,
          title: {
            display: !!options.title,
            text: options.title
          },
          tooltip: {
            callbacks: {
              label: (context) => {
                const formatter = options.formatTooltip || options.formatY || formatNumber;
                return `${context.dataset.label}: ${formatter(context.parsed.y)}`;
              }
            }
          }
        },
        ...options.chartOptions
      }
    };

    this.chart = new Chart(this.canvas, config);
    return this.chart;
  }

  /**
   * Create a line chart
   */
  lineChart(data, options = {}) {
    this.destroy();

    const datasets = Array.isArray(data.datasets) ? data.datasets : [{
      label: options.label || 'Data',
      data: data.values || data.map(d => d.value),
      borderColor: options.color || CHART_COLORS.primary,
      backgroundColor: options.fillColor || CHART_COLORS.primary + '20',
      fill: options.fill || false,
      tension: options.tension || 0.1
    }];

    const config = {
      type: 'line',
      data: {
        labels: data.labels || data.map(d => d.label),
        datasets: datasets
      },
      options: {
        ...DEFAULT_CHART_CONFIG,
        scales: {
          y: {
            beginAtZero: options.beginAtZero !== false,
            ticks: {
              callback: options.formatY || formatNumber
            }
          }
        },
        plugins: {
          ...DEFAULT_CHART_CONFIG.plugins,
          title: {
            display: !!options.title,
            text: options.title
          }
        },
        ...options.chartOptions
      }
    };

    this.chart = new Chart(this.canvas, config);
    return this.chart;
  }

  /**
   * Create a doughnut/pie chart
   */
  doughnutChart(data, options = {}) {
    this.destroy();

    const colors = options.colors || COLOR_PALETTES.federal;

    const config = {
      type: 'doughnut',
      data: {
        labels: data.labels || data.map(d => d.label),
        datasets: [{
          data: data.values || data.map(d => d.value),
          backgroundColor: colors,
          borderWidth: options.borderWidth || 2,
          borderColor: '#fff'
        }]
      },
      options: {
        ...DEFAULT_CHART_CONFIG,
        cutout: options.cutout || '50%',
        plugins: {
          ...DEFAULT_CHART_CONFIG.plugins,
          title: {
            display: !!options.title,
            text: options.title
          },
          tooltip: {
            callbacks: {
              label: (context) => {
                const formatter = options.formatTooltip || formatNumber;
                const percentage = ((context.parsed / data.total) * 100).toFixed(1);
                return `${context.label}: ${formatter(context.parsed)} (${percentage}%)`;
              }
            }
          }
        },
        ...options.chartOptions
      }
    };

    this.chart = new Chart(this.canvas, config);
    return this.chart;
  }

  /**
   * Create a horizontal bar chart
   */
  horizontalBarChart(data, options = {}) {
    const barOptions = {
      ...options,
      chartOptions: {
        indexAxis: 'y',
        ...options.chartOptions
      }
    };
    return this.barChart(data, barOptions);
  }

  /**
   * Create a stacked bar chart
   */
  stackedBarChart(datasets, labels, options = {}) {
    this.destroy();

    const chartDatasets = datasets.map((dataset, index) => ({
      label: dataset.label,
      data: dataset.data,
      backgroundColor: dataset.color || COLOR_PALETTES.federal[index % COLOR_PALETTES.federal.length],
      stack: 'stack1'
    }));

    const config = {
      type: 'bar',
      data: {
        labels: labels,
        datasets: chartDatasets
      },
      options: {
        ...DEFAULT_CHART_CONFIG,
        scales: {
          x: {
            stacked: true
          },
          y: {
            stacked: true,
            beginAtZero: true,
            ticks: {
              callback: options.formatY || formatNumber
            }
          }
        },
        plugins: {
          ...DEFAULT_CHART_CONFIG.plugins,
          title: {
            display: !!options.title,
            text: options.title
          }
        },
        ...options.chartOptions
      }
    };

    this.chart = new Chart(this.canvas, config);
    return this.chart;
  }

  /**
   * Create a scatter plot
   */
  scatterChart(data, options = {}) {
    this.destroy();

    const config = {
      type: 'scatter',
      data: {
        datasets: [{
          label: options.label || 'Data',
          data: data, // Expected format: [{x: 1, y: 2}, ...]
          backgroundColor: options.color || CHART_COLORS.primary,
          borderColor: options.borderColor || CHART_COLORS.dark
        }]
      },
      options: {
        ...DEFAULT_CHART_CONFIG,
        scales: {
          x: {
            type: 'linear',
            position: 'bottom',
            title: {
              display: !!options.xTitle,
              text: options.xTitle
            },
            ticks: {
              callback: options.formatX || formatNumber
            }
          },
          y: {
            title: {
              display: !!options.yTitle,
              text: options.yTitle
            },
            ticks: {
              callback: options.formatY || formatNumber
            }
          }
        },
        plugins: {
          ...DEFAULT_CHART_CONFIG.plugins,
          title: {
            display: !!options.title,
            text: options.title
          }
        },
        ...options.chartOptions
      }
    };

    this.chart = new Chart(this.canvas, config);
    return this.chart;
  }

  /**
   * Update chart data (for existing charts)
   */
  updateData(newData, datasetIndex = 0) {
    if (!this.chart) return;

    if (newData.labels) {
      this.chart.data.labels = newData.labels;
    }

    if (newData.values || newData.data) {
      this.chart.data.datasets[datasetIndex].data = newData.values || newData.data;
    }

    this.chart.update();
  }

  /**
   * Common budget chart (currency formatting)
   */
  budgetChart(data, options = {}) {
    return this.barChart(data, {
      ...options,
      formatY: formatCurrency,
      formatTooltip: formatCurrency,
      color: CHART_COLORS.success
    });
  }

  /**
   * Common performance chart (percentage formatting)
   */
  performanceChart(data, options = {}) {
    return this.barChart(data, {
      ...options,
      formatY: (value) => formatPercentage(value / 100),
      formatTooltip: (value) => formatPercentage(value / 100),
      color: CHART_COLORS.info
    });
  }

  /**
   * Workforce demographics chart
   */
  workforceChart(data, options = {}) {
    return this.horizontalBarChart(data, {
      ...options,
      formatY: formatNumber,
      color: CHART_COLORS.primary
    });
  }

  /**
   * Trend chart (line chart with time series)
   */
  trendChart(data, options = {}) {
    return this.lineChart(data, {
      ...options,
      fill: true,
      tension: 0.3,
      color: CHART_COLORS.primary,
      formatY: options.formatY || formatNumber
    });
  }
}

/**
 * Static factory methods for quick chart creation
 */
export const Charts = {
  /**
   * Create a simple bar chart
   */
  bar(canvasId, data, options) {
    return new ChartBuilder(canvasId).barChart(data, options);
  },

  /**
   * Create a simple line chart
   */
  line(canvasId, data, options) {
    return new ChartBuilder(canvasId).lineChart(data, options);
  },

  /**
   * Create a simple doughnut chart
   */
  doughnut(canvasId, data, options) {
    return new ChartBuilder(canvasId).doughnutChart(data, options);
  },

  /**
   * Create a budget chart with currency formatting
   */
  budget(canvasId, data, options) {
    return new ChartBuilder(canvasId).budgetChart(data, options);
  },

  /**
   * Create a performance chart with percentage formatting
   */
  performance(canvasId, data, options) {
    return new ChartBuilder(canvasId).performanceChart(data, options);
  },

  /**
   * Create a workforce chart
   */
  workforce(canvasId, data, options) {
    return new ChartBuilder(canvasId).workforceChart(data, options);
  },

  /**
   * Create a trend chart
   */
  trend(canvasId, data, options) {
    return new ChartBuilder(canvasId).trendChart(data, options);
  }
};

// Legacy compatibility - expose globally
if (typeof window !== 'undefined') {
  window.ChartBuilder = ChartBuilder;
  window.Charts = Charts;
}