/**
 * Dynamic Recipient Resolution Engine (Stage-Based Module Access)
 * Resolves active user emails based on Target Module Access permissions in Users sheet.
 */

import { listUsers } from '../users/usersService.js';
import { hasModuleAccess } from '../permissions.js';
import { EMAIL_EVENTS } from './emailEvents.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  return EMAIL_REGEX.test(email.trim());
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

/**
 * Maps new target order stage or email event to target module key.
 */
export function getStageTargetModule(newStage, event) {
  const stage = String(newStage || '').trim();
  switch (stage) {
    case 'Processing':
      return 'order';
    case 'Material Required':
      return 'materialRequest';
    case 'Material Available':
      return 'order';
    case 'Invoice':
      return 'invoice';
    case 'Payment':
      return 'payment';
    case 'Dispatch':
      return 'dispatch';
    case 'Delivery':
    case 'Delivered':
      return 'delivery';
    default:
      if (event === EMAIL_EVENTS.ORDER_WON || event === EMAIL_EVENTS.MATERIAL_AVAILABLE) return 'order';
      if (event === EMAIL_EVENTS.MATERIAL_REQUIRED) return 'materialRequest';
      if (event === EMAIL_EVENTS.INVOICE_CREATED) return 'invoice';
      if (event === EMAIL_EVENTS.PAYMENT_CREATED) return 'payment';
      if (event === EMAIL_EVENTS.DISPATCH_CREATED) return 'dispatch';
      if (event === EMAIL_EVENTS.DELIVERY_CREATED || event === EMAIL_EVENTS.ORDER_DELIVERED) return 'delivery';
      return 'order';
  }
}

/**
 * Resolves target active user emails based strictly on target Module Access permissions
 * and per-user `emailNotification` opt-in flag (`TRUE` sends email, `FALSE` skips).
 */
export async function resolveStageRecipients({ newStage, event, recordData = {}, users: providedUsers }) {
  const targetModule = getStageTargetModule(newStage, event);
  const recipientEmails = new Set();
  let matchedEligibleUsers = 0;

  try {
    const users = Array.isArray(providedUsers) ? providedUsers : await listUsers();
    // Filter active users with valid email addresses
    const activeUsers = (users || []).filter(
      (u) => String(u.status || '').trim().toLowerCase() === 'active'
    );

    for (const user of activeUsers) {
      const email = normalizeEmail(user.email);
      if (!isValidEmail(email)) continue;

      // Check if user has required module access for target module (e.g. 'order', 'invoice', etc.)
      // Note: hasModuleAccess evaluates user.moduleAccess ('all', 'all+user', or array including targetModule).
      // If user's module access does not match, user is not included.
      if (hasModuleAccess(user, targetModule)) {
        matchedEligibleUsers += 1;
        // Skip users whose Email Notification flag is explicitly false
        if (user.emailNotification === false) {
          console.log(`[emailRecipients] Skipping ${email} (emailNotification=false).`);
          continue;
        }
        recipientEmails.add(email);
      }
    }
  } catch (err) {
    console.error('[emailRecipients] Error fetching active users:', err.message);
  }

  // Fallback to environment notification recipient strictly if ZERO matching active users exist.
  // Do NOT fall back if matching users exist and all of them explicitly disabled email alerts.
  if (recipientEmails.size === 0 && matchedEligibleUsers === 0) {
    const fallbackEnv = process.env.NOTIFICATION_FALLBACK_EMAIL || process.env.FALLBACK_NOTIFICATION_EMAIL || process.env.DEFAULT_NOTIFICATION_EMAIL || 'dme@deepsikha.in';
    if (fallbackEnv) {
      for (const raw of fallbackEnv.split(',')) {
        const e = normalizeEmail(raw);
        if (isValidEmail(e)) recipientEmails.add(e);
      }
    }
  }

  return Array.from(recipientEmails);
}

/** Legacy wrapper for backward compatibility */
export async function resolveEmailRecipients({ event, recordData = {} }) {
  const newStage = recordData.orderStatus || recordData.newStatus || recordData.status || '';
  return resolveStageRecipients({ newStage, event, recordData });
}

