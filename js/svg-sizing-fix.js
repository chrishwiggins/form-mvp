/**
 * SVG Sizing Fix
 * Fixes SVG icon sizing issues with Tailwind CSS classes
 * Used by: federal-analysis.html, [page not in this copy]
 */

(function() {
    function fixSVGSizing() {
        const svgs = document.querySelectorAll('svg.w-4, svg.w-5, svg.w-8, svg.icon-chevron');
        svgs.forEach(svg => {
            if (svg.classList.contains('w-4')) {
                svg.style.width = '1rem';
                svg.style.height = '1rem';
            } else if (svg.classList.contains('w-5') || svg.classList.contains('icon-chevron')) {
                svg.style.width = '1.25rem';
                svg.style.height = '1.25rem';
            } else if (svg.classList.contains('w-8')) {
                svg.style.width = '2rem';
                svg.style.height = '2rem';
            }
        });
    }

    // Fix on load and after any DOM changes
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', fixSVGSizing);
    } else {
        fixSVGSizing();
    }

    // Also fix after dynamic content is added (for pages with MutationObserver needs)
    if (typeof window.enableSVGObserver !== 'undefined' && window.enableSVGObserver) {
        const observer = new MutationObserver(fixSVGSizing);
        observer.observe(document.body, { childList: true, subtree: true });
    }
})();
