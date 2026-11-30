// Site-wide Chart.js defaults. Loaded right after chart.umd.min.js so every
// chart uses the site's body font (Inter) instead of Chart.js's Helvetica.
if (window.Chart) {
  Chart.defaults.font.family = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
}
