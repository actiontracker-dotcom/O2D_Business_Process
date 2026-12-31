/**
 * Strict Role-Based Recipient Resolution Engine (Department-Entry Phases)
 *
 * Every recipient MUST satisfy ALL conditions:
 *   1. User Status = Active
 *   2. Valid email address
 *   3. Email Notification = TRUE (never bypass FALSE)
 *   4. Authorized module access for destination department (hasModuleAccess)
 *
 * NO unauthorized fallback recipients: if zero eligible users exist,
 * return an empty list and log the exact reason.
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
 * Maps destination stage or primary email event strictly to its target module key.
 */
export function getStageTargetModule(newStage, event) {
  // Primary event takes priority when provided explicitly
  switch (event) {
    case EMAIL_EVENTS.ORDER_WON:
      return 'order';
    case EMAIL_EVENTS.ACCOUNTS_READY:
      return 'accounts';
    case EMAIL_EVENTS.INVOICE_READY:
    case EMAIL_EVENTS.INVOICE_CREATED:
      return 'invoice';
    case EMAIL_EVENTS.DISPATCH_READY:
    case EMAIL_EVENTS.DISPATCH_CREATED:
      return 'dispatch';
    case EMAIL_EVENTS.DELIVERY_READY:
    case EMAIL_EVENTS.DELIVERY_CREATED:
    case EMAIL_EVENTS.ORDER_DELIVERED:
      return 'delivery';
    case EMAIL_EVENTS.MATERIAL_REQUIRED:
      return 'materialRequest';
    case EMAIL_EVENTS.PAYMENT_CREATED:
      return 'payment';
    default:
      break;
  }

  const stage = String(newStage || '').trim().toLowerCase();
  switch (stage) {
    case 'order':
    case 'orders':
    case 'processing':
    case 'available':
    case 'material available':
    case 'won':
      return 'order';
    case 'accounts':
    case 'accounts ready':
    case 'pending verification':
      return 'accounts';
    case 'material required':
    case 'order to company':
      return 'materialRequest';
    case 'invoice':
    case 'invoice ready':
      return 'invoice';
    case 'payment':
      return 'payment';
    case 'dispatch':
    case 'dispatch ready':
      return 'dispatch';
    case 'delivery':
    case 'delivery ready':
    case 'partially delivered':
    case 'delivered':
      return 'delivery';
    default:
      return '';
  }
}

/**
 * Returns full resolution details including authorized user objects (for
 * per-user signed action tokens) and structured skip counts/reasons.
 */
export async function resolveStageRecipientsDetailed({ newStage, event, users: providedUsers }) {
  const targetModule = getStageTargetModule(newStage, event);
  const result = {
    targetModule,
    recipients: [],
    eligibleUsers: [],
    skippedInactive: 0,
    skippedInvalidEmail: 0,
    skippedUnauthorized: 0,
    skippedOptOut: 0,
    reason: '',
  };

  if (!targetModule) {
    result.reason = `No module mapping defined for stage "${newStage}" / event "${event}".`;
    console.warn(`[emailRecipients] ${result.reason}`);
    return result;
  }

  let users = [];
  try {
    users = Array.isArray(providedUsers) ? providedUsers : await listUsers();
  } catch (err) {
    result.reason = `Failed to load users: ${err.message}`;
    console.error(`[emailRecipients] ${result.reason}`);
    return result;
  }

  const seenEmails = new Set();

  for (const user of users || []) {
    if (String(user.status || '').trim().toLowerCase() !== 'active') {
      result.skippedInactive += 1;
      continue;
    }

    if (!hasModuleAccess(user, targetModule)) {
      result.skippedUnauthorized += 1;
      continue;
    }

    if (user.emailNotification === false) {
      result.skippedOptOut += 1;
      continue;
    }

    const email = normalizeEmail(user.email);
    if (!isValidEmail(email)) {
      result.skippedInvalidEmail += 1;
      continue;
    }

    if (seenEmails.has(email)) continue;
    seenEmails.add(email);

    result.recipients.push(email);
    result.eligibleUsers.push({
      userId: String(user.userId || '').trim(),
      username: String(user.username || '').trim(),
      fullName: String(user.fullName || user.username || email).trim(),
      email,
      role: String(user.role || '').trim(),
      moduleAccess: user.moduleAccess,
    });
  }

  if (result.recipients.length === 0) {
    result.reason = result.skippedOptOut > 0
      ? `All ${result.skippedOptOut} authorized active user(s) for module "${targetModule}" have Email Notification disabled.`
      : `No active users with valid email and "${targetModule}" module access.`;
    console.log(`[emailRecipients] Skipped notification for "${targetModule}": ${result.reason}`);
  }

  return result;
}

/** Backward-compatible helper returning unique authorized recipient email addresses. */
export async function resolveStageRecipients({ newStage, event, recordData = {}, users: providedUsers }) {
  const details = await resolveStageRecipientsDetailed({ newStage, event, recordData, users: providedUsers });
  return details.recipients;
}

/** Legacy wrapper for backward compatibility */
export async function resolveEmailRecipients({ event, recordData = {} }) {
  const newStage = recordData.orderStatus || recordData.newStatus || recordData.status || '';
  return resolveStageRecipients({ newStage, event, recordData });
}
