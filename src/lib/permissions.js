/**
 * Role-based permission configuration.
 *
 * Each role maps to an array of page/path prefixes it may access.
 * Used by both the Sidebar (UI filtering) and can be imported by
 * API routes for server-side enforcement.
 */

export const ALL_ROLES = ['Admin', 'Accounts', 'Logistics', 'Invoice', 'Order'];

export const INVENTORY_PREFIXES = ['/inventory', '/locations', '/purchase', '/reports', '/masters', '/admin'];

/**
 * Page-level access: which path prefixes each role can access.
 * An empty array means the role has no access to that section.
 */
export const PAGE_PERMISSIONS = {
  Admin: [
    '/dashboard', '/otd-dashboard',
    '/orders', '/purchase-orders', '/oem-orders',
    '/invoices', '/payments', '/dispatch', '/delivery',
    '/inventory', '/locations', '/purchase', '/reports', '/masters',
    '/admin',
  ],
  Accounts: [
    '/dashboard', '/otd-dashboard',
    '/orders', '/purchase-orders', '/oem-orders',
    '/invoices', '/payments',
    '/inventory', '/locations', '/reports', '/masters',
  ],
  Logistics: [
    '/dashboard', '/otd-dashboard',
    '/orders', '/purchase-orders', '/oem-orders',
    '/dispatch', '/delivery',
    '/inventory', '/locations', '/reports', '/masters',
  ],
  Invoice: [
    '/dashboard', '/otd-dashboard',
    '/orders', '/purchase-orders', '/oem-orders',
    '/invoices', '/payments',
    '/inventory', '/locations', '/reports', '/masters',
  ],
  Order: [
    '/dashboard', '/otd-dashboard',
    '/orders', '/purchase-orders', '/oem-orders',
    '/inventory', '/locations', '/reports', '/masters',
  ],
};

/**
 * API-level access: which API path prefixes each role can access for READ.
 * Write access is controlled per-route via requireAuth() calls.
 */
export const API_READ_PERMISSIONS = {
  Admin: ['*'],
  Accounts: ['/api/orders', '/api/purchase-orders', '/api/oem-orders', '/api/invoices', '/api/payments', '/api/inventory', '/api/otd-dashboard', '/api/material-requests'],
  Logistics: ['/api/orders', '/api/purchase-orders', '/api/oem-orders', '/api/dispatch', '/api/delivery', '/api/invoices', '/api/payments', '/api/inventory', '/api/otd-dashboard', '/api/material-requests'],
  Invoice: ['/api/orders', '/api/purchase-orders', '/api/oem-orders', '/api/invoices', '/api/payments', '/api/inventory', '/api/otd-dashboard', '/api/material-requests'],
  // Order role reads invoices/dispatch/delivery ONLY to display the common
  // lifecycle status + related IDs on their Order rows — no write access.
  Order: ['/api/orders', '/api/purchase-orders', '/api/oem-orders', '/api/material-requests', '/api/invoices', '/api/payments', '/api/dispatch', '/api/delivery', '/api/inventory', '/api/otd-dashboard'],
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
  '/api/purchase-orders': ['Admin', 'Order'],
  '/api/purchase-orders/*': ['Admin', 'Order'],
  '/api/oem-orders': ['Admin', 'Order'],
  '/api/oem-orders/*': ['Admin', 'Order'],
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
      { label: 'OTD Dashboard', href: '/otd-dashboard', icon: 'LayoutDashboard' },
      { label: 'Orders', href: '/orders', icon: 'ShoppingBag' },
      { label: 'Material Requests', href: '/orders/material-requests', icon: 'ClipboardList', roles: ['Admin', 'Order'] },
    ],
  },
  {
    title: 'PROCUREMENT',
    items: [
      { label: 'Purchase Orders', href: '/purchase-orders', icon: 'ShoppingCart' },
      { label: 'OEM Orders', href: '/oem-orders', icon: 'FileStack' },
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
      { label: 'Inventory', href: '/inventory/dashboard', icon: 'Boxes' },
    ],
  },
];

export const INVENTORY_SECTIONS = [
  {
    title: 'INVENTORY',
    items: [
      { label: 'Dashboard', href: '/inventory/dashboard', icon: 'LayoutDashboard' },
      { label: 'All Stock', href: '/inventory', icon: 'Boxes', excludes: ['/inventory/dashboard'] },
      { label: 'In Stock', href: '/inventory/in-stock', icon: 'CheckCircle2' },
      { label: 'Low Stock', href: '/inventory/low-stock', icon: 'AlertTriangle' },
      { label: 'Out of Stock', href: '/inventory/out-of-stock', icon: 'XCircle' },
      { label: 'Need to Order', href: '/inventory/need-to-order', icon: 'ShoppingCart' },
    ],
  },
  {
    title: 'LOCATIONS',
    items: [
      { label: 'A - Raipur', href: '/locations/A', icon: 'MapPin' },
      { label: 'B - Raigarh', href: '/locations/B', icon: 'MapPin' },
      { label: 'C - Ambikapur', href: '/locations/C', icon: 'MapPin' },
      { label: 'D - Satna', href: '/locations/D', icon: 'MapPin' },
    ],
  },
  {
    title: 'PURCHASE',
    items: [
      { label: 'Pending Orders (HO)', href: '/purchase/pending-orders', icon: 'Clock' },
      { label: 'Reorder Required', href: '/purchase/reorder', icon: 'ShoppingCart' },
      { label: 'Purchase History', href: '/purchase/history', icon: 'History' },
    ],
  },
  {
    title: 'REPORTS',
    items: [
      { label: 'Stock Report', href: '/reports/stock', icon: 'FileBarChart' },
      { label: 'Location Report', href: '/reports/location', icon: 'MapPinned' },
      { label: 'Stock Value Report', href: '/reports/value', icon: 'FileBarChart' },
      { label: 'Group Report', href: '/reports/group', icon: 'FileText' },
      { label: 'HSN Report', href: '/reports/hsn', icon: 'Hash' },
      { label: 'Aging Report', href: '/reports/aging', icon: 'Clock' },
    ],
  },
  {
    title: 'MASTERS',
    items: [
      { label: 'Groups', href: '/masters/groups', icon: 'Tags' },
      { label: 'Sub Groups', href: '/masters/subgroups', icon: 'Tags' },
      { label: 'Locations', href: '/masters/locations', icon: 'MapPinned' },
      { label: 'HSN Codes', href: '/masters/hsn', icon: 'Hash' },
    ],
  },
  {
    title: 'ADMIN',
    items: [
      { label: 'Import Data', href: '/admin/import', icon: 'Upload', roles: ['Admin'] },
      { label: 'Export Data', href: '/admin/export', icon: 'Download', roles: ['Admin'] },
      { label: 'User Management', href: '/admin/users', icon: 'Users', roles: ['Admin'] },
      { label: 'Settings', href: '/admin/settings', icon: 'Settings', roles: ['Admin'] },
      { label: 'Activity Logs', href: '/admin/activity-logs', icon: 'ScrollText', roles: ['Admin'] },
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
