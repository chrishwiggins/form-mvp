/**
 * Data Formatting Utilities
 * Common data transformation and formatting functions
 */

import { FORMAT_CONFIG } from './constants.js';

/**
 * Format currency values with automatic scaling
 */
export function formatCurrency(value, options = {}) {
  if (value === null || value === undefined || isNaN(value)) {
    return 'N/A';
  }

  const absValue = Math.abs(value);
  let scaledValue = value;
  let suffix = '';

  // Auto-scale for large numbers
  if (absValue >= 1_000_000_000_000) {
    scaledValue = value / 1_000_000_000_000;
    suffix = 'T';
  } else if (absValue >= 1_000_000_000) {
    scaledValue = value / 1_000_000_000;
    suffix = 'B';
  } else if (absValue >= 1_000_000) {
    scaledValue = value / 1_000_000;
    suffix = 'M';
  } else if (absValue >= 1_000) {
    scaledValue = value / 1_000;
    suffix = 'K';
  }

  const config = { ...FORMAT_CONFIG.currency, ...options };
  const formatted = new Intl.NumberFormat('en-US', config).format(scaledValue);

  return formatted + suffix;
}

/**
 * Format percentage values
 */
export function formatPercentage(value, options = {}) {
  if (value === null || value === undefined || isNaN(value)) {
    return 'N/A';
  }

  const config = { ...FORMAT_CONFIG.percentage, ...options };
  return new Intl.NumberFormat('en-US', config).format(value);
}

/**
 * Format large numbers with commas
 */
export function formatNumber(value, options = {}) {
  if (value === null || value === undefined || isNaN(value)) {
    return 'N/A';
  }

  const config = { ...FORMAT_CONFIG.number, ...options };
  return new Intl.NumberFormat('en-US', config).format(value);
}

/**
 * Format dates consistently
 */
export function formatDate(date, format = 'short') {
  if (!date) return 'N/A';

  const dateObj = date instanceof Date ? date : new Date(date);

  if (isNaN(dateObj.getTime())) {
    return 'Invalid Date';
  }

  const options = {
    short: { year: 'numeric', month: 'short', day: 'numeric' },
    long: { year: 'numeric', month: 'long', day: 'numeric' },
    yearMonth: { year: 'numeric', month: 'short' },
    monthDay: { month: 'short', day: 'numeric' }
  };

  return new Intl.DateTimeFormat('en-US', options[format]).format(dateObj);
}

/**
 * Format fiscal year display
 */
export function formatFiscalYear(fy) {
  if (!fy) return 'N/A';

  // Handle different input formats
  if (typeof fy === 'string') {
    if (fy.startsWith('FY')) {
      return fy;
    }
    if (fy.length === 4) {
      return `FY${fy}`;
    }
    if (fy.length === 2) {
      return `FY20${fy}`;
    }
  }

  if (typeof fy === 'number') {
    if (fy > 2000) {
      return `FY${fy}`;
    }
    if (fy < 100) {
      return `FY20${fy.toString().padStart(2, '0')}`;
    }
  }

  return fy.toString();
}

/**
 * Truncate text with ellipsis
 */
export function truncateText(text, maxLength = 100) {
  if (!text) return '';

  if (text.length <= maxLength) {
    return text;
  }

  return text.substring(0, maxLength - 3) + '...';
}

/**
 * Convert camelCase/snake_case to Title Case
 */
export function toTitleCase(str) {
  if (!str) return '';

  return str
    .replace(/([A-Z])/g, ' $1') // Add space before capitals
    .replace(/[_-]/g, ' ') // Replace underscores and dashes with spaces
    .replace(/\w\S*/g, (txt) => // Capitalize first letter of each word
      txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase()
    )
    .trim();
}

/**
 * Format agency names consistently
 */
export function formatAgencyName(agencyKey) {
  const agencyNames = {
    state: 'State Department',
    va: 'Veterans Affairs',
    doj: 'Justice Department',
    usda: 'Agriculture',
    commerce: 'Commerce',
    hhs: 'Health & Human Services',
    education: 'Education',
    dhs: 'Homeland Security',
    defense: 'Defense',
    treasury: 'Treasury',
    labor: 'Labor',
    energy: 'Energy',
    transportation: 'Transportation',
    hud: 'Housing & Urban Development',
    usaid: 'USAID'
  };

  return agencyNames[agencyKey] || toTitleCase(agencyKey);
}

/**
 * Calculate percentage change
 */
export function calculatePercentageChange(oldValue, newValue) {
  if (oldValue === null || oldValue === undefined || oldValue === 0) {
    return newValue > 0 ? Infinity : 0;
  }

  return ((newValue - oldValue) / oldValue) * 100;
}

/**
 * Format percentage change with trend indicators
 */
export function formatPercentageChange(oldValue, newValue, options = {}) {
  const change = calculatePercentageChange(oldValue, newValue);

  if (!isFinite(change)) {
    return options.showArrows ? '→ N/A' : 'N/A';
  }

  const formatted = formatPercentage(change / 100);
  const arrow = options.showArrows
    ? (change > 0 ? '↗ ' : change < 0 ? '↘ ' : '→ ')
    : '';

  return arrow + formatted;
}

/**
 * Group array of objects by a key
 */
export function groupBy(array, key) {
  return array.reduce((result, item) => {
    const group = item[key];
    if (!result[group]) {
      result[group] = [];
    }
    result[group].push(item);
    return result;
  }, {});
}

/**
 * Sort array by multiple criteria
 */
export function multiSort(array, criteria) {
  return array.sort((a, b) => {
    for (const criterion of criteria) {
      const { key, order = 'asc' } = criterion;
      const aVal = a[key];
      const bVal = b[key];

      let result = 0;
      if (aVal < bVal) result = -1;
      if (aVal > bVal) result = 1;

      if (result !== 0) {
        return order === 'desc' ? -result : result;
      }
    }
    return 0;
  });
}

/**
 * Deep clone object (simple implementation)
 */
export function deepClone(obj) {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }

  if (obj instanceof Date) {
    return new Date(obj.getTime());
  }

  if (obj instanceof Array) {
    return obj.map(item => deepClone(item));
  }

  if (typeof obj === 'object') {
    const cloned = {};
    for (const key in obj) {
      if (obj.hasOwnProperty(key)) {
        cloned[key] = deepClone(obj[key]);
      }
    }
    return cloned;
  }

  return obj;
}

/**
 * Debounce function calls
 */
export function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

/**
 * Generate unique ID
 */
export function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2);
}

/**
 * Check if value is empty (null, undefined, empty string, empty array)
 */
export function isEmpty(value) {
  return (
    value === null ||
    value === undefined ||
    value === '' ||
    (Array.isArray(value) && value.length === 0) ||
    (typeof value === 'object' && Object.keys(value).length === 0)
  );
}