/**
 * Shared Constants
 * Common values used across multiple pages
 */

// Chart color schemes (consistent across all visualizations)
export const CHART_COLORS = {
  primary: '#3B82F6',      // Tailwind blue-500
  secondary: '#10B981',    // Tailwind emerald-500
  accent: '#F59E0B',       // Tailwind amber-500
  danger: '#EF4444',       // Tailwind red-500
  warning: '#F59E0B',      // Tailwind amber-500
  success: '#10B981',      // Tailwind emerald-500
  info: '#06B6D4',         // Tailwind cyan-500
  dark: '#1F2937',         // Tailwind gray-800
  light: '#F9FAFB'         // Tailwind gray-50
};

// Color palettes for multi-series charts
export const COLOR_PALETTES = {
  federal: ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#06B6D4'],
  budget: ['#10B981', '#F59E0B', '#EF4444'],
  performance: ['#3B82F6', '#06B6D4', '#8B5CF6']
};

// Common API endpoints
export const API_ENDPOINTS = {
  agencies: '/api/agencies',
  assessments: '/api/assessment',
  citations: '/api/citations',
  monitoring: '/api/monitoring'
};

// Data file paths
export const DATA_PATHS = {
  agencies: '/data/agencies.json',
  fedscope: '/data/fedscope_demographics.json',
  budget: '/data/cbj_appropriations.json'
};

// Common CSS classes for consistent styling
export const CSS_CLASSES = {
  chartContainer: 'w-full h-96 border border-gray-200 rounded-lg p-4',
  loadingSpinner: 'animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600',
  errorMessage: 'bg-red-50 border border-red-200 rounded-md p-4 text-red-800',
  successMessage: 'bg-green-50 border border-green-200 rounded-md p-4 text-green-800',
  button: 'inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md',
  buttonPrimary: 'text-white bg-blue-600 hover:bg-blue-700',
  buttonSecondary: 'text-blue-700 bg-blue-100 hover:bg-blue-200'
};

// Format configuration
export const FORMAT_CONFIG = {
  currency: {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  },
  percentage: {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  },
  number: {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }
};

// Animation durations (milliseconds)
export const ANIMATION = {
  fast: 150,
  normal: 300,
  slow: 500,
  chart: 750
};

// Breakpoints for responsive design
export const BREAKPOINTS = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  '2xl': 1536
};

// Agency metadata (commonly referenced)
export const AGENCY_INFO = {
  state: { name: 'State Department', color: '#3B82F6' },
  va: { name: 'Veterans Affairs', color: '#10B981' },
  doj: { name: 'Justice Department', color: '#F59E0B' },
  usda: { name: 'Agriculture', color: '#EF4444' },
  commerce: { name: 'Commerce', color: '#8B5CF6' },
  hhs: { name: 'Health & Human Services', color: '#06B6D4' },
  education: { name: 'Education', color: '#EC4899' },
  dhs: { name: 'Homeland Security', color: '#6B7280' }
};

// Default chart configuration
export const DEFAULT_CHART_CONFIG = {
  responsive: true,
  maintainAspectRatio: false,
  animation: {
    duration: ANIMATION.chart
  },
  plugins: {
    legend: {
      position: 'top'
    }
  }
};

// Error messages
export const ERROR_MESSAGES = {
  networkError: 'Unable to load data. Please check your internet connection.',
  authError: 'Authentication failed. Please log in again.',
  notFound: 'The requested data was not found.',
  serverError: 'A server error occurred. Please try again later.',
  validationError: 'Please check your input and try again.',
  unknownError: 'An unexpected error occurred.'
};

// Success messages
export const SUCCESS_MESSAGES = {
  dataSaved: 'Data saved successfully.',
  dataLoaded: 'Data loaded successfully.',
  actionCompleted: 'Action completed successfully.'
};