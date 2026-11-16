/**
 * Dynamic Recipient Resolution Engine
 * Resolves active user emails based on Module Access permissions and order assignments.
 */

import { listUsers } from '@/lib/users/usersService';
import { EMAIL_EVENTS } from './emailEvents';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  return EMAIL_REGEX.test(email.trim());
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

/**
 * Maps email event type to target module access permissions.
 */
function getEventModuleKey(event) {
  switch (event) {
    case EMAIL_EVENTS.ORDER_WON:
    case EMAIL_EVENTS.MATERIAL_AVAILABLE:
      return 'order';
    case EMAIL_EVENTS.MATERIAL_REQUIRED:
      return 'order'; // also matches purchase/inventory users
    case EMAIL_EVENTS.INVOICE_CREATED:
      return 'invoice';
    case EMAIL_EVENTS.PAYMENT_CREATED:
      return 'payment';
    case EMAIL_EVENTS.DISPATCH_CREATED:
      return 'dispatch';
    case EMAIL_EVENTS.DELIVERY_CREATED:
    case EMAIL_EVENTS.ORDER_DELIVERED:
      return 'delivery';
    default:
      return 'order';
  }
}

/**
 * Resolves target email addresses for a specific event and order record.
 */
export async function resolveEmailRecipients({ event, recordData = {} }) {
  const targetModule = getEventModuleKey(event);
  const recipientEmails = new Set();

  try {
    const users = await listUsers();
    const activeUsers = (users || []).filter((u) => String(u.status || '').toLowerCase() === 'active');

    for (const user of activeUsers) {
      const email = normalizeEmail(user.email);
      if (!isValidEmail(email)) continue;

      const role = String(user.role || '').toLowerCase();
      const access = user.moduleAccess;

      // 1. Admin users always qualify
      if (role === 'admin' || access === 'all' || access === 'all+user') {
        recipientEmails.add(email);
        continue;
      }

      // 2. Specific module access match
      if (Array.isArray(access) && access.includes(targetModule)) {
        recipientEmails.add(email);
        continue;
      }

      // 3. Department string match
      const dept = String(user.department || '').toLowerCase();
      if (
        (targetModule === 'order' && (dept.includes('order') || dept.includes('sales'))) ||
        (targetModule === 'invoice' && (dept.includes('invoice') || dept.includes('account') || dept.includes('billing'))) ||
        (targetModule === 'payment' && (dept.includes('payment') || dept.includes('account') || dept.includes('finance'))) ||
        (targetModule === 'dispatch' && (dept.includes('dispatch') || dept.includes('logistics') || dept.includes('shipping'))) ||
        (targetModule === 'delivery' && (dept.includes('delivery') || dept.includes('logistics')))
      ) {
        recipientEmails.add(email);
      }
    }
  } catch (err) {
    console.error('[emailRecipients] Error fetching active users:', err.message);
  }

  // Add assigned salesperson email if present
  if (recordData.salesPersonEmail && isValidEmail(recordData.salesPersonEmail)) {
    recipientEmails.add(normalizeEmail(recordData.salesPersonEmail));
  }
  if (recordData.createdByEmail && isValidEmail(recordData.createdByEmail)) {
    recipientEmails.add(normalizeEmail(recordData.createdByEmail));
  }

  // Fallback to environment notification recipient if no users match
  if (recipientEmails.size === 0) {
    const fallbackEnv = process.env.NOTIFICATION_FALLBACK_EMAIL || process.env.FALLBACK_NOTIFICATION_EMAIL || process.env.DEFAULT_NOTIFICATION_EMAIL;
    if (fallbackEnv) {
      for (const raw of fallbackEnv.split(',')) {
        const e = normalizeEmail(raw);
        if (isValidEmail(e)) recipientEmails.add(e);
      }
    }
  }

  return Array.from(recipientEmails);
}
