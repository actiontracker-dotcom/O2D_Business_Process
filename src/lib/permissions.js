/**
 * Module-based Permission Configuration
 *
 * Centralized permission system for business modules and user management.
 * Module Access is a single field that can be:
 *   - 'all+user' = all business modules + User Management
 *   - 'all' = all business modules only (NO User Management)
 *   - 'user' = User Management only
 *   - 'order' = only Order
 *   - 'order,inventory' = multiple specific modules
 */

// Valid business module keys (canonical)
export const VALID_MODULE_KEYS = ['accounts', 'receivables', 'order', 'inventory', 'invoice', 'payment', 'dispatch', 'delivery', 'partialDeliver', 'otd', 'materialRequest', 'status'];

// Legacy role to module keys mapping (for backward compatibility with existing sheet data)
export const LEGACY_ROLE_TO_MODULES = {
  'order': ['order', 'inventory', 'otd', 'status', 'partialDeliver'],
  'accounts': ['accounts','receivables','order', 'invoice', 'payment', 'inventory', 'otd', 'status', 'partialDeliver'],
  'logistics': ['order', 'dispatch', 'delivery', 'partialDeliver', 'inventory', 'otd', 'status'],
  'invoice': ['order', 'invoice', 'payment', 'inventory', 'otd', 'status', 'partialDeliver'],
};

// Business module definitions
export const MODULES = {
  order: {
    key: 'order',
    label: 'Orders',
    routes: ['/orders', '/orders/*'],
    apis: ['/api/orders','/api/accounts'],
    description: 'Order management',
  },
  materialRequest: {
    key: 'materialRequest',
    label: 'Material Request',
    routes: ['/orders/material-requests', '/orders/material-requests/*'],
    apis: ['/api/material-requests'],
    description: 'Material request management',
  },
  status: {
    key: 'status',
    label: 'Status',
    href: '/orders/status',
    routes: ['/orders/status', '/orders/status/*', '/orders/all', '/orders/all/*', '/all-orders'],
    apis: ['/api/orders','/api/accounts'],
    description: 'Order status history and completed archive',
  },
  accounts: {key:'accounts', label:'Accounts', routes:['/accounts'], apis:['/api/accounts'], description:'Verify payments, approve credit, hold and collect'},
  receivables: {key:'receivables', label:'Receivables', routes:['/receivables'], apis:['/api/accounts'], description:'View outstanding Accounts balances'},
  invoice: {
    key: 'invoice',
    label: 'Invoices',
    routes: ['/invoices', '/invoices/*'],
    apis: ['/api/invoices','/api/accounts'],
    description: 'Invoice creation and management',
  },
  payment: {
    key: 'payment',
    label: 'Payments',
    routes: ['/payments', '/payments/*'],
    apis: ['/api/payments'],
    description: 'Payment recording and verification',
  },
  dispatch: {
    key: 'dispatch',
    label: 'Dispatch',
    routes: ['/dispatch', '/dispatch/*'],
    apis: ['/api/dispatch'],
    description: 'Dispatch creation and completion',
  },
  delivery: {
    key: 'delivery',
    label: 'Delivery',
    routes: ['/delivery', '/delivery/*'],
    apis: ['/api/delivery'],
    description: 'Delivery creation, completion and POD',
  },
  partialDeliver: {
    key: 'partialDeliver',
    label: 'Partial Deliver',
    routes: ['/partial-deliver', '/partial-deliver/*'],
    apis: ['/api/delivery', '/api/dispatch', '/api/orders'],
    description: 'Partial delivery management and tracking',
  },
  inventory: {
    key: 'inventory',
    label: 'Inventory',
    // Sidebar link target: the graph dashboard. `routes` below remains the
    // authorization list (what users with this module may access) — the All
    // Stock table at /inventory stays reachable via the dashboard's button.
    href: '/inventory/dashboard',
    routes: ['/inventory', '/inventory/dashboard', '/inventory/in-stock', '/inventory/low-stock', '/inventory/out-of-stock', '/inventory/need-to-order', '/locations', '/reports', '/masters'],
    apis: ['/api/inventory', '/api/otd-dashboard'],
    description: 'Inventory management, stock, reports, masters',
  },
  otd: {
    key: 'otd',
    label: 'OTD Dashboard',
    routes: ['/dashboard', '/otd-dashboard'],
    apis: ['/api/otd-dashboard'],
    description: 'OTD Dashboard and overview',
  },
};

// User Management (Administration) - separate from business modules
export const ADMIN_MODULE = {
  key: 'admin',
  label: 'User Management',
  routes: ['/admin/users'],
  apis: ['/api/admin/users', '/api/admin/users/*'],
  description: 'User administration',
};

// All module keys for easy iteration
export const MODULE_KEYS = Object.keys(MODULES);
export const ALL_MODULE_KEYS = [...MODULE_KEYS, 'admin'];

/**
 * Normalizes an array of module strings:
 * - Lowercases all entries
 * - Validates against VALID_MODULE_KEYS
 * - Removes duplicates
 * - Optionally expands legacy role names (only for single-value legacy role input)
 */
function normalizeModuleArray(arr, expandLegacyRoles = true) {
  const seen = new Set();
  const result = [];
  for (const item of arr) {
    const lower = String(item).trim().toLowerCase();
    if (!lower) continue;
    // Handle legacy role names only if explicitly allowed (for single-value legacy role input)
    if (expandLegacyRoles && LEGACY_ROLE_TO_MODULES[lower]) {
      for (const mod of LEGACY_ROLE_TO_MODULES[lower]) {
        if (!seen.has(mod)) {
          seen.add(mod);
          result.push(mod);
        }
      }
    } else if (VALID_MODULE_KEYS.includes(lower)) {
      if (!seen.has(lower)) {
        seen.add(lower);
        result.push(lower);
      }
    }
    // Unknown/invalid module keys are silently ignored
  }
  return result;
}

/**
 * Parses the moduleAccess value from session/user object.
 * Returns an object with:
 *   - businessModules: array of business module keys (or 'all' for all)
 *   - hasUserManagement: boolean
 *   - isAllModules: boolean (true if 'all' or 'all+user')
 *   - isUserOnly: boolean (true if 'user')
 */
function parseModuleAccess(moduleAccess) {
  if (!moduleAccess) return { businessModules: [], hasUserManagement: false, isAllModules: false, isUserOnly: false };

  // Handle array input (already parsed from JWT/session)
  if (Array.isArray(moduleAccess)) {
    const normalized = normalizeModuleArray(moduleAccess, false); // false = don't expand legacy roles for list items
    const hasUserMgmt = normalized.includes('user');
    const businessModules = normalized.filter(m => m !== 'user');
    return {
      businessModules: businessModules.length === 0 ? [] : businessModules,
      hasUserManagement: hasUserMgmt,
      isAllModules: false,
      isUserOnly: !hasUserMgmt && businessModules.length === 0,
    };
  }

  // Handle string input
  const v = String(moduleAccess).trim();
  if (!v) return { businessModules: [], hasUserManagement: false, isAllModules: false, isUserOnly: false };

  // Handle special values (case-insensitive)
  const lower = v.toLowerCase();
  if (lower === 'all+user') {
    return { businessModules: 'all', hasUserManagement: true, isAllModules: true, isUserOnly: false };
  }
  if (lower === 'all') {
    return { businessModules: 'all', hasUserManagement: false, isAllModules: true, isUserOnly: false };
  }
  if (lower === 'user') {
    return { businessModules: [], hasUserManagement: true, isAllModules: false, isUserOnly: true };
  }

  // Check if the ENTIRE value is a legacy role name (not a comma-separated list or JSON)
  // Only expand legacy roles for single values, not for lists
  if (LEGACY_ROLE_TO_MODULES[lower] && !v.includes(',')) {
    const expanded = LEGACY_ROLE_TO_MODULES[lower];
    const hasUserMgmt = expanded.includes('user');
    const businessModules = expanded.filter(m => m !== 'user');
    return {
      businessModules: businessModules.length === 0 ? [] : businessModules,
      hasUserManagement: hasUserMgmt,
      isAllModules: false,
      isUserOnly: !hasUserMgmt && businessModules.length === 0,
    };
  }

  // Try JSON array
  try {
    const parsed = JSON.parse(v);
    if (Array.isArray(parsed)) {
      const normalized = normalizeModuleArray(parsed, false); // false = don't expand legacy roles for list items
      const hasUserMgmt = normalized.includes('user');
      const businessModules = normalized.filter(m => m !== 'user');
      return {
        businessModules: businessModules.length === 0 ? [] : businessModules,
        hasUserManagement: hasUserMgmt,
        isAllModules: false,
        isUserOnly: !hasUserMgmt && businessModules.length === 0,
      };
    }
  } catch {}

  // Fallback: comma-separated string - treat each part as a module key, NOT a legacy role
  const parts = v.split(',').map(s => s.trim()).filter(Boolean);
  const normalized = normalizeModuleArray(parts, false); // false = don't expand legacy roles for list items
  const hasUserMgmt = normalized.includes('user');
  const businessModules = normalized.filter(m => m !== 'user');
  return {
    businessModules: businessModules.length === 0 ? [] : businessModules,
    hasUserManagement: hasUserMgmt,
    isAllModules: false,
    isUserOnly: !hasUserMgmt && businessModules.length === 0,
  };
}

/**
 * Checks if a user has access to a specific business module.
 * @param {Object} user - User object from session
 * @param {string} moduleKey - Module key (e.g., 'order', 'inventory')
 * @returns {boolean}
 */
export function hasModuleAccess(user, moduleKey) {
  if (!user) return false;
  const parsed = parseModuleAccess(user.moduleAccess);
  if (parsed.businessModules === 'all') return true;
  if (Array.isArray(parsed.businessModules)) return parsed.businessModules.includes(moduleKey);
  return false;
}

/**
 * Checks if a user has access to User Management (admin module).
 * @param {Object} user - User object from session
 * @returns {boolean}
 */
export function hasUserManagementAccess(user) {
  if (!user) return false;
  const parsed = parseModuleAccess(user.moduleAccess);
  return parsed.hasUserManagement;
}

/**
 * Gets all accessible business modules for a user.
 * @param {Object} user - User object from session
 * @returns {Array<string>} Array of module keys
 */
export function getUserModules(user) {
  if (!user) return [];
  const parsed = parseModuleAccess(user.moduleAccess);
  if (parsed.businessModules === 'all') return MODULE_KEYS;
  if (Array.isArray(parsed.businessModules)) return parsed.businessModules.filter(k => MODULE_KEYS.includes(k));
  return [];
}

/**
 * Gets all accessible routes for a user (for sidebar filtering).
 * @param {Object} user - User object from session
 * @returns {Array<string>} Array of route paths
 */
export function getUserRoutes(user) {
  const modules = getUserModules(user);
  let routes = modules.flatMap(m => MODULES[m]?.routes || []);
  if (hasUserManagementAccess(user)) {
    routes = [...routes, ...ADMIN_MODULE.routes];
  }
  // Always include dashboard if user has any module
  if (modules.length > 0 && !routes.includes('/dashboard')) {
    routes.unshift('/dashboard');
  }
  return routes;
}

/**
 * Gets the default landing page for a user based on their module access.
 * Priority order:
 * 1. OTD Dashboard (/otd-dashboard) - if user has 'otd' module access
 * 2. Other business modules in SECTION_ORDER priority
 * 3. User Management (/admin/users) - if user has user management access
 * 4. Fallback to /no-access if user has no accessible pages
 * @param {Object} user - User object from session
 * @returns {string} Default landing page path
 */
export function getDefaultLandingPage(user) {
  if (!user) return '/no-access';

  const modules = getUserModules(user);
  const hasUserMgmt = hasUserManagementAccess(user);

  // Priority 1: OTD Dashboard (main dashboard)
  if (modules.includes('otd')) {
    return '/otd-dashboard';
  }

  // Priority 2: Other business modules in SECTION_ORDER priority
  // SECTION_ORDER: OTD (already checked), FULFILLMENT, INVENTORY, ADMINISTRATION
  const fulfillmentModules = ['accounts','receivables','order', 'invoice', 'payment', 'dispatch', 'delivery'];
  const inventoryModules = ['inventory'];

  for (const moduleKey of fulfillmentModules) {
    if (modules.includes(moduleKey)) {
      const mod = MODULES[moduleKey];
      if (mod?.routes?.length > 0) return mod.routes[0];
    }
  }

  for (const moduleKey of inventoryModules) {
    if (modules.includes(moduleKey)) {
      const mod = MODULES[moduleKey];
      if (mod?.routes?.length > 0) return mod.routes[0];
    }
  }

  // Priority 3: User Management
  if (hasUserMgmt) {
    return ADMIN_MODULE.routes[0] || '/admin/users';
  }

  // Priority 4: No accessible pages
  return '/no-access';
}

/**
 * Gets all accessible API prefixes for a user.
 * @param {Object} user - User object from session
 * @returns {Array<string>} Array of API path prefixes
 */
export function getUserAPIPrefixes(user) {
  const modules = getUserModules(user);
  let apis = modules.flatMap(m => MODULES[m]?.apis || []);
  if (hasUserManagementAccess(user)) {
    apis = [...apis, ...ADMIN_MODULE.apis];
  }
  return apis;
}

/**
 * Checks if a user can access a page route.
 * @param {Object} user - User object from session
 * @param {string} pathname - Current path
 * @returns {boolean}
 */
export function canAccessPage(user, pathname) {
  if (!user || !pathname) return false;
  const routes = getUserRoutes(user);
  return routes.some(prefix => pathname === prefix || pathname.startsWith(prefix + '/'));
}

/**
 * Checks if a user can read from an API route.
 * @param {Object} user - User object from session
 * @param {string} apiPath - API path
 * @param {string} method - HTTP method
 * @returns {boolean}
 */
export function canAccessAPI(user, apiPath, method = 'GET') {
  if (!user || !apiPath) return false;
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const prefixes = getUserAPIPrefixes(user);
    return prefixes.some(prefix => {
      if (prefix.endsWith('*')) {
        const base = prefix.slice(0, -1);
        return apiPath.startsWith(base);
      }
      return apiPath === prefix || apiPath.startsWith(prefix + '/');
    });
  }
  return canWriteAPI(user, apiPath, method);
}

/**
 * Checks if a user can write to an API route.
 * This is a separate code path from read access (canAccessAPI) so that
 * read-only module access can be enforced in the future without changing
 * the read path. Currently, write access uses the same module-based API
 * prefixes as read access (module access = read + write), preserving
 * existing application behavior.
 * @param {Object} user - User object from session
 * @param {string} apiPath - API path
 * @param {string} method - HTTP method
 * @returns {boolean}
 */
export function canWriteAPI(user, apiPath, method) {
  if (!user || !apiPath) return false;
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return canAccessAPI(user, apiPath);
  // Write access check — separate from read access. Uses the same
  // module-based API prefixes for now, establishing a distinct code path
  // that can enforce read-only restrictions later.
  const prefixes = getUserAPIPrefixes(user);
  return prefixes.some(prefix => {
    if (prefix.endsWith('*')) {
      const base = prefix.slice(0, -1);
      return apiPath.startsWith(base);
    }
    return apiPath === prefix || apiPath.startsWith(prefix + '/');
  });
}

// Legacy role-based permissions (for backward compatibility during migration)
export const LEGACY_ROLE_MODULES = {
  Admin: 'all',
  Accounts: ['accounts','receivables','order', 'invoice', 'payment', 'inventory', 'otd'],
  Logistics: ['order', 'dispatch', 'delivery', 'inventory', 'otd'],
  Invoice: ['order', 'invoice', 'payment', 'inventory', 'otd'],
  Order: ['order', 'inventory', 'otd'],
};

/**
 * Gets default module access for a legacy role (for migration).
 * @param {string} role - Legacy role
 * @returns {Array<string>|'all'} Module access
 */
export function getDefaultModulesForRole(role) {
  return LEGACY_ROLE_MODULES[role] || [];
}