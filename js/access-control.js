/**
 * Access Control Module
 * Implements SEC.1 - Tiered access levels
 *
 * Reads the role from the user_role cookie, which the worker sets at login
 * beside the HttpOnly auth_token (createRoleCookie in _worker.js). The JWT
 * itself is HttpOnly, so page JS cannot read it; an earlier version tried,
 * never found it, and labelled every account "Public Viewer" (2026-10-24).
 *
 * Tiers are the PM doc's four, keyed by the five stored roles exactly as
 * api/_helpers.js maps them: user = Public, viewer = Funder, tester = QA,
 * PM and dev = Admin. These flags only shape the page; the worker enforces
 * access.
 */

const FULL_PERMISSIONS = {
    view_hierarchy: true,
    view_all_levels: true,
    view_staffing_data: true,
    view_staffing_changes: true,
    view_trend_data: true,
    export_data: true
};

const FULL_FILTERS = {
    max_depth: null,
    show_staffing: true,
    show_trend_data: true
};

const ACCESS_TIERS = {
    admin: {
        level: 4,
        display_name: 'Admin',
        permissions: FULL_PERMISSIONS,
        data_filters: FULL_FILTERS
    },
    qa: {
        level: 3,
        display_name: 'QA',
        permissions: FULL_PERMISSIONS,
        data_filters: FULL_FILTERS
    },
    funder: {
        level: 2,
        display_name: 'Funder',
        permissions: FULL_PERMISSIONS,
        data_filters: FULL_FILTERS
    },
    // Public cannot open the tier-3 pages that load this module (the org
    // chart among them); it is also the fallback when no role cookie is set.
    public: {
        level: 1,
        display_name: 'Public',
        permissions: {
            view_hierarchy: true,
            view_all_levels: false,
            view_staffing_data: false,
            view_staffing_changes: false,
            view_trend_data: false,
            export_data: false
        },
        data_filters: {
            max_depth: 2,
            show_staffing: false,
            show_trend_data: false
        }
    }
};

// Stored role (config/users.json) -> tier
const ROLE_TIER = {
    user: 'public',
    viewer: 'funder',
    tester: 'qa',
    PM: 'admin',
    dev: 'admin'
};

// Current user's access info (populated from the role cookie)
let currentUserAccess = null;

function readRoleCookie() {
    const row = document.cookie.split('; ').find(r => r.startsWith('user_role='));
    return row ? decodeURIComponent(row.slice('user_role='.length)) : '';
}

/**
 * Initialize access control from the user_role cookie
 */
function initAccessControl() {
    try {
        const role = readRoleCookie();
        const tier = ROLE_TIER[role];
        if (!tier) {
            console.warn('No known role cookie; using the Public tier');
        }
        currentUserAccess = ACCESS_TIERS[tier || 'public'];
    } catch (error) {
        console.warn('Failed to initialize access control:', error);
        currentUserAccess = ACCESS_TIERS.public;
    }
}

/**
 * Get current user's access tier
 */
function getUserAccess() {
    if (!currentUserAccess) {
        initAccessControl();
    }
    return currentUserAccess;
}

/**
 * Check if user has a specific permission
 */
function hasPermission(permission) {
    const access = getUserAccess();
    return access.permissions[permission] || false;
}

/**
 * Get data filter settings for current user
 */
function getDataFilters() {
    const access = getUserAccess();
    return access.data_filters;
}

/**
 * Filter hierarchy data based on user's access level
 * @param {Object} node - Hierarchy node
 * @param {number} currentDepth - Current depth in tree
 * @returns {Object|null} Filtered node or null if hidden
 */
function filterHierarchyNode(node, currentDepth = 0) {
    const filters = getDataFilters();

    // Check depth limit
    if (filters.max_depth !== null && currentDepth > filters.max_depth) {
        return null;
    }

    // Clone node to avoid mutation
    const filteredNode = { ...node };

    // Remove staffing data if not permitted
    if (!filters.show_staffing) {
        delete filteredNode.employees;
        delete filteredNode.staffing;
        delete filteredNode.agysub_employees;
    }

    // Filter children recursively
    if (node.children && node.children.length > 0) {
        if (filters.max_depth !== null && currentDepth >= filters.max_depth) {
            // At max depth - show count but not details
            filteredNode.children = [];
            filteredNode.hidden_children = node.children.length;
        } else {
            filteredNode.children = node.children
                .map(child => filterHierarchyNode(child, currentDepth + 1))
                .filter(child => child !== null);
        }
    }

    return filteredNode;
}

/**
 * Check if trends view should be shown
 */
function canViewTrends() {
    return hasPermission('view_trend_data');
}

/**
 * Check if staffing data should be shown
 */
function canViewStaffing() {
    return hasPermission('view_staffing_data');
}

/**
 * Check if export is permitted
 */
function canExport() {
    return hasPermission('export_data');
}

/**
 * Get role display badge HTML
 */
function getRoleBadge() {
    const access = getUserAccess();
    const colors = {
        admin: 'bg-red-100 text-red-800',
        qa: 'bg-purple-100 text-purple-800',
        funder: 'bg-blue-100 text-blue-800',
        public: 'bg-gray-100 text-gray-800'
    };

    const tier = Object.keys(ACCESS_TIERS).find(t => ACCESS_TIERS[t] === access) || 'public';

    return `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${colors[tier]}">${access.display_name}</span>`;
}

// Auto-initialize when script loads
if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAccessControl);
    } else {
        initAccessControl();
    }
}

// Export for use in other modules
if (typeof window !== 'undefined') {
    window.AccessControl = {
        init: initAccessControl,
        getUserAccess,
        hasPermission,
        getDataFilters,
        filterHierarchyNode,
        canViewTrends,
        canViewStaffing,
        canExport,
        getRoleBadge,
        ACCESS_TIERS,
        ROLE_TIER
    };
}
