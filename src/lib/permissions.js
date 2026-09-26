/**
 * Role-based permission configuration.
 *
 * Each role maps to an array of page/path prefixes it may access.
 * Used by both the Sidebar (UI filtering) and can be imported by
 * API routes for server-side enforcement.
 */

export const ALL_ROLES = ['Admin', 'Accounts', 'Logistics', 'Invoice', 'Order'];

/**
 * Page-level access: which path prefixes each role can access.
 * An empty array means the role has no access to that section.
 */
export const PAGE_PERMISSIONS = {
  Admin: [
    '/dashboard', '/otd-dashboard',
    '/orders',
    '/invoices', '/payments', '/dispatch', '/delivery',
    '/inventory', '/locations', '/purchase', '/reports', '/masters',
    '/admin',
  ],
  Accounts: [
    '/dashboard', '/otd-dashboard',
    '/orders',
    '/invoices', '/payments',
    '/inventory', '/locations', '/reports', '/masters',
  ],
  Logistics: [
    '/dashboard', '/otd-dashboard',
    '/orders',
    '/dispatch', '/delivery',
    '/inventory', '/locations', '/reports', '/masters',
  ],
  Invoice: [
    '/dashboard', '/otd-dashboard',
    '/orders',
    '/invoices', '/payments',
    '/inventory', '/locations', '/reports', '/masters',
  ],
  Order: [
    '/dashboard', '/otd-dashboard',
    '/orders',
    '/inventory', '/locations', '/reports', '/masters',
  ],
};

/**
 * API-level access: which API path prefixes each role can access for READ.
 * Write access is controlled per-route via requireAuth() calls.
 */
export const API_READ_PERMISSIONS = {
  Admin: ['*'],
  Accounts: ['/api/orders', '/api/invoices', '/api/payments', '/api/inventory', '/api/otd-dashboard', '/api/material-requests'],
  Logistics: ['/api/orders', '/api/dispatch', '/api/delivery', '/api/invoices', '/api/payments', '/api/inventory', '/api/otd-dashboard', '/api/material-requests'],
  Invoice: ['/api/orders', '/api/invoices', '/api/payments', '/api/inventory', '/api/otd-dashboard', '/api/material-requests'],
  // Order role reads invoices/dispatch/delivery ONLY to display the common
  // lifecycle status + related IDs on their Order rows — no write access.
  Order: ['/api/orders', '/api/material-requests', '/api/invoices', '/api/payments', '/api/dispatch', '/api/delivery', '/api/inventory', '/api/otd-dashboard'],
};

/**
 * Write (mutation) permissions per API resource.
 * Key = API path prefix, Value = roles allowed to write (POST/PATCH/PUT/DELETE).
 */
export const API_WRITE_PERMISSIONS = {
  '/api/orders': ['Admin', 'Order'],
  '/api/orders/sync': ['Admin'],
  '/api/orders/*/check-stock': ['Admin', 'Order'],
  '/api/orders/*/recheck-stock': ['Admin', 'Order'],
  '/api/orders/*/close': ['Admin', 'Order'],
  '/api/material-requests': ['Admin', 'Order'],
  '/api/material-requests/*': ['Admin', 'Order'],
  // Order role may CREATE an invoice from the Order workflow (stock available);
  // full invoice edit remains Invoice/Accounts/Admin.
  '/api/invoices': ['Admin', 'Accounts', 'Invoice', 'Order'],
  '/api/invoices/*': ['Admin', 'Accounts', 'Invoice'],
  '/api/invoices/*/send-to-payment': ['Admin', 'Invoice'],
  '/api/payments': ['Admin', 'Accounts'],
  '/api/payments/*': ['Admin', 'Accounts'],
  '/api/payments/*/verify': ['Admin', 'Accounts'],
  '/api/dispatch': ['Admin', 'Logistics'],
  '/api/dispatch/*': ['Admin', 'Logistics'],
  '/api/delivery': ['Admin', 'Logistics'],
  '/api/delivery/*': ['Admin', 'Logistics'],
  '/api/inventory': ['Admin'],
  '/api/inventory/import': ['Admin'],
  '/api/inventory/export': ['Admin'],
  '/api/inventory/refresh': ['Admin'],
  '/api/admin': ['Admin'],
  '/api/admin/*': ['Admin'],
  '/api/activity-logs': ['Admin'],
};

/**
 * Sidebar navigation items with role restrictions.
 * `roles` array = which roles see this item. If omitted, all roles see it.
 */
export const MODULE_SECTIONS = [
  {
    title: 'OTD',
    items: [
      { label: 'OTD Dashboard', href: '/dashboard', icon: 'LayoutDashboard' },
      { label: 'Orders', href: '/orders', icon: 'ShoppingBag' },
      { label: 'Material Requests', href: '/orders/material-requests', icon: 'ClipboardList', roles: ['Admin', 'Order'] },
    ],
  },
  {
    title: 'FULFILLMENT',
    items: [
      { label: 'Invoices', href: '/invoices', icon: 'FileText', roles: ['Admin', 'Accounts', 'Invoice'] },
      { label: 'Payments', href: '/payments', icon: 'CreditCard', roles: ['Admin', 'Accounts'] },
      { label: 'Dispatch', href: '/dispatch', icon: 'Truck', roles: ['Admin', 'Logistics'] },
      { label: 'Delivery', href: '/delivery', icon: 'PackageCheck', roles: ['Admin', 'Logistics'] },
    ],
  },
  {
    title: 'INVENTORY',
    items: [
      // Single entry point into the Inventory application. Clicking it opens the
      // Inventory Dashboard; `activePrefixes` keeps it highlighted on every
      // /inventory/* route without adding Inventory sub-navigation to this menu.
      { label: 'Inventory', href: '/inventory/dashboard', icon: 'Boxes', activePrefixes: ['/inventory'] },
    ],
  },
];

/**
 * Check if a role can access a given page path.
 */
export function canAccessPage(role, pathname) {
  if (!role || !pathname) return false;
  const allowed = PAGE_PERMISSIONS[role] || [];
  return allowed.some((prefix) => pathname === prefix || pathname.startsWith(prefix + '/'));
}

/**
 * Filter sidebar sections by role, removing items the user cannot see.
 */
export function filterSectionsByRole(sections, role) {
  if (!role) return [];
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => {
        if (!item.roles) return true;
        return item.roles.includes(role);
      }),
    }))
    .filter((section) => section.items.length > 0);
}
