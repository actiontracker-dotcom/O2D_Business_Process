/**
 * Department aliases and role/module mapping for each workflow stage/department.
 */
const DEPARTMENT_MAPPINGS = {
  Orders: {
    deptNames: ['orders', 'order', 'sales'],
    moduleKeys: ['order'],
    legacyRoles: ['admin', 'order'],
  },
  'Material Required': {
    deptNames: ['material', 'purchase', 'mr', 'store', 'inventory'],
    moduleKeys: ['order', 'inventory'],
    legacyRoles: ['admin', 'order'],
  },
  'Material Available': {
    deptNames: ['orders', 'invoice', 'sales'],
    moduleKeys: ['order', 'invoice'],
    legacyRoles: ['admin', 'order', 'invoice'],
  },
  Invoice: {
    deptNames: ['invoice', 'invoices', 'accounts', 'billing', 'finance'],
    moduleKeys: ['invoice'],
    legacyRoles: ['admin', 'invoice', 'accounts'],
  },
  Payment: {
    deptNames: ['payment', 'payments', 'accounts', 'finance'],
    moduleKeys: ['payment'],
    legacyRoles: ['admin', 'accounts'],
  },
  Dispatch: {
    deptNames: ['dispatch', 'logistics', 'warehouse', 'shipping'],
    moduleKeys: ['dispatch'],
    legacyRoles: ['admin', 'logistics'],
  },
  Delivery: {
    deptNames: ['delivery', 'logistics', 'dispatch'],
    moduleKeys: ['delivery'],
    legacyRoles: ['admin', 'logistics'],
  },
};

/** Email validation regex */
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validates whether an email string is structurally valid.
 */
export function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const trimmed = email.trim();
  return EMAIL_REGEX.test(trimmed);
}

/**
 * Normalizes email address format.
 */
export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

/**
 * Resolves email recipients for a workflow event/department.
 *
 * Checks:
 * 1. Active users matching department name in User Management
 * 2. Active users with matching module access or role
 * 3. Fallback email from environment variables if no active department emails found
 *
 * @param {Object} params
 * @param {string} params.department - Target department / stage name
 * @param {string} [params.assignedUser] - Specific user assigned to the order/item
 * @param {Object} [params.orderData] - Order record data
 * @returns {Promise<string[]>} List of unique valid recipient email addresses
 */
export async function resolveDepartmentRecipients({ department, assignedUser, orderData, users: providedUsers }) {
  const departmentName = String(department || 'Orders').trim();
  const config = DEPARTMENT_MAPPINGS[departmentName] || DEPARTMENT_MAPPINGS.Orders;

  const recipientEmails = new Set();
  const optedOutEmails = new Set();
  let matchedEligibleUsers = 0;

  try {
    const users = Array.isArray(providedUsers)
      ? providedUsers
      : await (await import('../users/usersService.js').catch(() => ({ listUsers: async () => [] }))).listUsers();
    const activeUsers = (users || []).filter((u) => String(u.status || '').toLowerCase() === 'active');

    for (const user of activeUsers) {
      const userDept = String(user.department || '').trim().toLowerCase();
      const userRole = String(user.role || '').trim().toLowerCase();
      const userEmail = normalizeEmail(user.email);

      if (!isValidEmail(userEmail)) continue;

      if (user.emailNotification === false) {
        optedOutEmails.add(userEmail);
      }

      // 1. Department name match
      const isDeptMatch = config.deptNames.some((d) => userDept === d || userDept.includes(d));

      // 2. Role or Admin match
      const isRoleMatch = userRole === 'admin' || config.legacyRoles.includes(userRole);

      // 3. Module access match
      let isModuleMatch = false;
      const access = user.moduleAccess;
      if (access === 'all' || access === 'all+user') {
        isModuleMatch = true;
      } else if (Array.isArray(access)) {
        isModuleMatch = config.moduleKeys.some((k) => access.includes(k));
      }

      if (isDeptMatch || isRoleMatch || isModuleMatch) {
        matchedEligibleUsers += 1;
        if (user.emailNotification === false) continue;
        recipientEmails.add(userEmail);
      }
    }
  } catch (err) {
    console.error('[notificationRecipients] Error listing users from User Management:', err.message);
  }

  // If specific assigned user email exists in orderData, add it unless explicitly opted out
  if (orderData?.salesPersonEmail && isValidEmail(orderData.salesPersonEmail)) {
    const spEmail = normalizeEmail(orderData.salesPersonEmail);
    if (!optedOutEmails.has(spEmail)) {
      recipientEmails.add(spEmail);
    }
  }

  // Fallback to environment variable configured recipient strictly if no matching active users exist
  if (recipientEmails.size === 0 && matchedEligibleUsers === 0) {
    const fallbackEnv = process.env.NOTIFICATION_FALLBACK_EMAIL || process.env.FALLBACK_NOTIFICATION_EMAIL || process.env.DEFAULT_NOTIFICATION_EMAIL;
    if (fallbackEnv) {
      const fallbackList = fallbackEnv.split(',').map((e) => e.trim());
      for (const email of fallbackList) {
        if (isValidEmail(email)) {
          recipientEmails.add(normalizeEmail(email));
        }
      }
    }
  }

  const finalRecipients = Array.from(recipientEmails);

  if (finalRecipients.length === 0) {
    console.warn(`[notificationRecipients] Warning: No valid recipient emails found for department "${departmentName}".`);
  }

  return finalRecipients;
}
