/**
 * Centralized Email Notification Service (SMTP-Only)
 * Main entry point for triggering stage-based notifications across all O2D business modules.
 * Zero dependency on external paid API services (Resend / SendGrid).
 */

import { getMailConfig, validateEmailConfig } from './emailConfig.js';
import { EMAIL_EVENTS } from './emailEvents.js';
import { resolveStageRecipients } from './emailRecipients.js';
import { generateEmailTemplate } from './emailTemplates.js';
import { sendSmtpEmail } from './smtpClient.js';
import { enqueueEmailJob, isJobAlreadyProcessed, recordCompletedJob } from './emailQueue.js';
import { getOrderById, getOrderItems } from '../orders/ordersService.js';
import { listUsers } from '../users/usersService.js';

// In-memory LRU cache to prevent duplicate triggers in the same runtime process
const SENT_EVENTS_CACHE = new Set();
const MAX_CACHE_SIZE = 1000;

function rememberEvent(idempotencyKey) {
  SENT_EVENTS_CACHE.add(idempotencyKey);
  if (SENT_EVENTS_CACHE.size > MAX_CACHE_SIZE) {
    const first = SENT_EVENTS_CACHE.values().next().value;
    if (first) SENT_EVENTS_CACHE.delete(first);
  }
}

function normalizeStageName(stage) {
  return String(stage || '').trim().replace(/\s+/g, '_').toUpperCase() || 'UNKNOWN';
}

const KNOWN_USERS_MAP = new Map([
  ['usr-20261017-0007', 'Alok'],
  ['usr-20261005-0001', 'Amol'],
  ['usr-20261017-0002', 'Demo Order'],
  ['usr-20261017-0003', 'Nutan'],
  ['usr-20261017-0004', 'Chetan'],
  ['usr-20261017-0005', 'Sumeet'],
  ['usr-20261017-0006', 'Alam'],
]);

/**
 * Resolves a raw user string (User ID like USR-20261017-0007, username, or email)
 * to the user's Full Name (e.g. "Alok").
 */
export async function resolveUserName(rawUser) {
  if (!rawUser) return 'System';
  const trimmed = String(rawUser).trim();
  if (!trimmed) return 'System';

  const lower = trimmed.toLowerCase();

  if (KNOWN_USERS_MAP.has(lower)) {
    return KNOWN_USERS_MAP.get(lower);
  }

  // If already a human name (does not start with USR- and has no @), return as-is
  if (!lower.startsWith('usr-') && !lower.includes('@')) {
    return trimmed;
  }

  try {
    const users = await listUsers().catch(() => []);
    const match = users.find((u) => {
      const uid = String(u.userId || '').trim().toLowerCase();
      const uname = String(u.username || '').trim().toLowerCase();
      const email = String(u.email || '').trim().toLowerCase();
      return (uid && uid === lower) || (uname && uname === lower) || (email && email === lower);
    });

    if (match) {
      const resolved = match.fullName || match.username || match.userId;
      if (resolved) return resolved;
    }
  } catch (_) {}

  return trimmed;
}

/**
 * Directly dispatches email over SMTP socket connection.
 */
export async function sendDirectEmail({ recipients, subject, html, text }) {
  const config = getMailConfig();
  if (!config.enabled) {
    return { success: false, error: 'Email system disabled via EMAIL_ENABLED=false' };
  }

  if (!config.smtp.host) {
    console.warn('[emailService] Warning: SMTP host is missing in environment variables.');
    return { success: false, error: 'No SMTP provider configured (SMTP_HOST missing).' };
  }

  return await sendSmtpEmail({
    smtp: config.smtp,
    from: config.from,
    recipients,
    subject,
    html,
    text,
  });
}

/**
 * Main entry point for business modules to trigger stage-based email notifications.
 * Non-blocking: executes asynchronously so main business API routes return immediately.
 * Idempotent: Every stage transition event generates a single canonical idempotency key.
 */
export function triggerEmailNotification({ event, orderId, previousStage, newStage, recordData = {}, extraDetails = {} }) {
  const normalizedOrderId = String(orderId || recordData.orderId || recordData.id || '').trim();
  if (!normalizedOrderId) return;

  const currentStage = String(newStage || recordData.orderStatus || recordData.status || recordData.currentStage || '').trim();
  const prevStage = String(previousStage || extraDetails.previousStatus || recordData.previousStatus || 'INIT').trim();
  const eventName = event || EMAIL_EVENTS.ORDER_WON;

  // Single authoritative idempotency key per order transition event / record
  const recordId = extraDetails.recordId || recordData.id || '';
  const ref = recordId && recordId !== normalizedOrderId ? `_${recordId}` : '';
  const idempotencyKey = `${normalizedOrderId}_${normalizeStageName(prevStage)}_${normalizeStageName(currentStage)}${ref}`;

  // In-memory idempotency check: skip duplicate triggers in current runtime process immediately
  if (SENT_EVENTS_CACHE.has(idempotencyKey)) {
    console.log(`[emailService] In-memory duplicate trigger skipped for idempotency key "${idempotencyKey}".`);
    return;
  }
  rememberEvent(idempotencyKey);

  // Execute asynchronously (non-blocking)
  setImmediate(async () => {
    try {
      // Disk-backed idempotency check: skip duplicate triggers across process restarts / queue
      const alreadyProcessed = await isJobAlreadyProcessed(idempotencyKey);
      if (alreadyProcessed) {
        console.log(`[emailService] Disk-backed duplicate notification skipped for idempotency key "${idempotencyKey}".`);
        return;
      }

      const { valid, reason } = validateEmailConfig();
      if (!valid) {
        console.log(`[emailService] Email dispatch skipped: ${reason}`);
        return;
      }

      const config = getMailConfig();

      // Fetch complete order details and order items
      let fetchedOrder = null;
      try {
        fetchedOrder = await getOrderById(normalizedOrderId, { fresh: false });
      } catch (err) {
        console.warn(`[emailService] Could not fetch order record for ${normalizedOrderId}:`, err.message);
      }

      let fetchedItems = [];
      try {
        fetchedItems = await getOrderItems(normalizedOrderId, { fresh: false });
      } catch (err) {
        console.warn(`[emailService] Could not fetch order items for ${normalizedOrderId}:`, err.message);
      }

      // Resolve User ID to Full Name for Updated By field in email template
      const rawUser = extraDetails.user || recordData.updatedBy || recordData.createdBy || recordData.user || fetchedOrder?.updatedBy || fetchedOrder?.createdBy || 'System';
      const resolvedUserName = await resolveUserName(rawUser);

      const updatedExtraDetails = {
        ...extraDetails,
        user: resolvedUserName,
      };

      const mergedRecordData = {
        ...(fetchedOrder || {}),
        ...recordData,
        updatedBy: resolvedUserName,
        createdBy: recordData.createdBy ? await resolveUserName(recordData.createdBy) : resolvedUserName,
        customerName: recordData.customerName || recordData.CustomerName || fetchedOrder?.customerName || fetchedOrder?.['Customer Name'] || '',
        totalOrderAmount: recordData.totalOrderAmount || recordData.totalInvoiceAmount || recordData.orderValue || fetchedOrder?.totalOrderAmount || fetchedOrder?.orderValue || 0,
      };

      // 1. Resolve recipients matching target stage module access
      const resolvedRecipients = await resolveStageRecipients({
        newStage: currentStage,
        event: eventName,
        recordData: mergedRecordData,
      });

      if (resolvedRecipients.length === 0) {
        console.warn(`[emailService] No active user recipients found with module access for stage "${currentStage}" on order ${normalizedOrderId}.`);
        return;
      }

      // 2. Handle Test Mode Redirection
      const finalRecipients = config.testMode ? [config.testRecipient] : resolvedRecipients;

      // 3. Render Stage-Specific HTML & Text Templates
      const { subject, html, text } = generateEmailTemplate({
        event: eventName,
        orderId: normalizedOrderId,
        previousStage: prevStage,
        newStage: currentStage,
        recordData: mergedRecordData,
        extraDetails: updatedExtraDetails,
        orderItems: fetchedItems,
        appUrl: config.appUrl,
        isTestMode: config.testMode,
        originalRecipients: resolvedRecipients,
      });

      // 4. Send Email via SMTP
      const result = await sendDirectEmail({
        recipients: finalRecipients,
        subject,
        html,
        text,
      });

      if (result.success) {
        console.log(`[emailService] Successfully sent stage email for Order ${normalizedOrderId} (${prevStage} -> ${currentStage}) to ${finalRecipients.join(', ')} via ${result.provider}.`);
        await recordCompletedJob({
          id: idempotencyKey,
          event: eventName,
          orderId: normalizedOrderId,
          recipients: finalRecipients,
          subject,
          html,
          text,
          provider: result.provider,
        });
      } else {
        // Enqueue job for cron retry
        await enqueueEmailJob({
          id: idempotencyKey,
          event: eventName,
          orderId: normalizedOrderId,
          recipients: finalRecipients,
          subject,
          html,
          text,
          error: result.error,
        });
      }
    } catch (err) {
      console.error(`[emailService] Error processing email notification for Order ${normalizedOrderId}:`, err.message);
      const fallbackConfig = getMailConfig();
      // Enqueue job for background retry
      await enqueueEmailJob({
        id: idempotencyKey,
        event: eventName,
        orderId: normalizedOrderId,
        recipients: [fallbackConfig.testRecipient || 'dme@deepsikha.in'],
        subject: `[O2D Error] ${currentStage} - Order ${normalizedOrderId}`,
        html: `<p>Failed email notification for stage ${currentStage}. Error: ${err.message}</p>`,
        text: `Failed email notification for stage ${currentStage}. Error: ${err.message}`,
        error: err.message,
      });
    }
  });
}

export { EMAIL_EVENTS };
