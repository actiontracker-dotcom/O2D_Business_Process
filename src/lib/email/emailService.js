/**
 * Centralized Role-Based Phase-Entry Email Notification Service
 *
 * Implements the 5 primary department-entry phases:
 *   1. ORDER_WON      -> Order module
 *   2. ACCOUNTS_READY -> Accounts module
 *   3. INVOICE_READY  -> Invoice module
 *   4. DISPATCH_READY -> Dispatch module
 *   5. DELIVERY_READY -> Delivery module
 *
 * Guarantees:
 *   - Strict role-based recipients (Active + Valid Email + Email Notification TRUE + Module Access).
 *   - Zero unauthorized fallback emails (logs Skipped reason when 0 eligible users exist).
 *   - Persistent Google Sheets queue (`Notification_Log`) for idempotency, retries & Vercel safety.
 *   - Per-user signed action links (`/action/[token]`) bound to user, order, batch & phase.
 *   - Never blocks or rolls back successful business transactions on SMTP failure.
 */

import { getMailConfig, validateEmailConfig } from './emailConfig.js';
import { EMAIL_EVENTS, PRIMARY_EMAIL_EVENTS, EVENT_METADATA } from './emailEvents.js';
import { resolveStageRecipientsDetailed } from './emailRecipients.js';
import { generateEmailTemplate } from './emailTemplates.js';
import { createActionToken, buildActionUrl } from './actionTokens.js';
import { sendSmtpEmail } from './smtpClient.js';
import {
  isJobAlreadyProcessed,
  recordNotificationOutcome,
  enqueueEmailJob,
} from './emailQueue.js';
import { getOrderById, getOrderItems } from '../orders/ordersService.js';
import { listUsers } from '../users/usersService.js';

function normalizeKeyPart(val) {
  return String(val || '').trim().replace(/\s+/g, '_').toUpperCase() || 'DEFAULT';
}

/** Builds a batch-aware canonical idempotency key per department-entry event. */
export function buildNotificationIdempotencyKey({ orderId, event, batchId = '', newStage = '' }) {
  const oid = normalizeKeyPart(orderId);
  const ev = normalizeKeyPart(event || newStage);
  const batch = batchId ? `:${normalizeKeyPart(batchId)}` : '';
  return `${oid}:${ev}${batch}`;
}

/** Resolves a raw User ID / username / email to Full Name via Users sheet (zero hardcoded list). */
export async function resolveUserName(rawUser) {
  if (!rawUser) return 'System';
  const trimmed = String(rawUser).trim();
  if (!trimmed) return 'System';
  const lower = trimmed.toLowerCase();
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
    if (match) return match.fullName || match.username || match.userId;
  } catch (_) {}
  return trimmed;
}

/** Directly dispatches email over SMTP socket connection. */
export async function sendDirectEmail({ recipients, subject, html, text }) {
  const config = getMailConfig();
  if (!config.enabled) {
    return { success: false, error: 'Email system disabled via EMAIL_ENABLED=false' };
  }
  if (!config.smtp.host) {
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
 * Awaited core processor for department-entry email notifications.
 * Can be called with dependency overrides (`storage`, `sender`, `users`, `orderLoader`, `itemsLoader`)
 * for safe offline automated tests (zero production emails sent in tests).
 */
export async function dispatchPhaseNotification({
  event,
  orderId,
  previousStage = '',
  newStage = '',
  batchId = '',
  scopeId = '',
  invoiceId = '',
  dispatchId = '',
  deliveryId = '',
  recordData = {},
  extraDetails = {},
  itemsOverride = null,
  // Optional dependency injection for tests
  storage,
  sender,
  users,
  orderLoader,
  itemsLoader,
  configOverride,
  enforcePrimaryOnly = true,
}) {
  const normalizedOrderId = String(orderId || recordData.orderId || '').trim();
  if (!normalizedOrderId) return { status: 'ignored', reason: 'Missing orderId' };

  const eventName = String(event || '').trim();
  if (enforcePrimaryOnly && !PRIMARY_EMAIL_EVENTS.has(eventName)) {
    return { status: 'ignored', reason: `Event "${eventName}" is outside the 5 primary department-entry phases.` };
  }

  const meta = EVENT_METADATA[eventName] || {};
  const destinationStage = String(newStage || meta.phase || '').trim();
  const effectiveBatchId = String(batchId || scopeId || invoiceId || dispatchId || deliveryId || '').trim();
  const baseIdempotencyKey = buildNotificationIdempotencyKey({
    orderId: normalizedOrderId,
    event: eventName,
    batchId: effectiveBatchId,
    newStage: destinationStage,
  });

  // Skip cleanly if this batch event was already queued/sent/skipped
  const alreadyHandled = await isJobAlreadyProcessed(baseIdempotencyKey, { storage });
  if (alreadyHandled) {
    return { status: 'duplicate', idempotencyKey: baseIdempotencyKey };
  }

  // Strict role-based recipient resolution (Active + Valid Email + Email Notification TRUE + Module Access)
  const resolution = await resolveStageRecipientsDetailed({
    newStage: destinationStage,
    event: eventName,
    users,
  });

  if (resolution.eligibleUsers.length === 0) {
    await recordNotificationOutcome({
      id: baseIdempotencyKey,
      event: eventName,
      orderId: normalizedOrderId,
      previousStage,
      newStage: destinationStage,
      department: meta.department || resolution.targetModule,
      recipients: [],
      subject: `[Skipped] ${meta.title || destinationStage} | ${normalizedOrderId}`,
      body: resolution.reason || 'No eligible recipients',
      status: 'Skipped',
      attempts: 0,
      error: resolution.reason || 'No eligible recipients',
      storage,
    });
    return {
      status: 'skipped',
      idempotencyKey: baseIdempotencyKey,
      reason: resolution.reason,
      targetModule: resolution.targetModule,
    };
  }

  const config = configOverride || getMailConfig();
  const validation = configOverride
    ? { valid: configOverride.enabled !== false && Boolean(configOverride.smtp?.host || sender), reason: 'Disabled or missing SMTP host' }
    : validateEmailConfig();

  // Load order details & items if not already provided
  let fetchedOrder = null;
  if (orderLoader) {
    fetchedOrder = await orderLoader(normalizedOrderId);
  } else if (!recordData.customerName) {
    fetchedOrder = await getOrderById(normalizedOrderId, { fresh: false }).catch(() => null);
  }

  let itemsList = Array.isArray(itemsOverride) ? itemsOverride : [];
  if (!itemsList.length && itemsLoader) {
    itemsList = await itemsLoader(normalizedOrderId);
  } else if (!itemsList.length && !itemsOverride) {
    itemsList = await getOrderItems(normalizedOrderId, { fresh: false }).catch(() => []);
  }

  const rawUser = extraDetails.user || recordData.updatedBy || recordData.createdBy || 'System';
  const resolvedActor = users ? rawUser : await resolveUserName(rawUser);

  const mergedRecordData = {
    ...(fetchedOrder || {}),
    ...recordData,
    updatedBy: resolvedActor,
  };
  const mergedExtra = {
    ...extraDetails,
    user: resolvedActor,
    batchId: effectiveBatchId,
  };

  const sendFn = sender || sendDirectEmail;
  const results = [];
  let anyFailed = false;
  let lastError = '';

  // In TEST MODE, send EXACTLY ONE consolidated preview email to EMAIL_TEST_RECIPIENT
  // (listing all original authorized recipients) so the test inbox is not flooded with N copies.
  // In PRODUCTION (`testMode = false`), each authorized user receives their own email with their
  // own user-bound signed `/action/[token]` link.
  const deliveryTargets = config.testMode
    ? [
        resolution.eligibleUsers.find(
          (u) => u.email === String(config.testRecipient || '').trim().toLowerCase()
        ) || resolution.eligibleUsers[0],
      ]
    : resolution.eligibleUsers;

  // Generate per-user signed action token so every forwarded email is bound to the authorized user
  for (const recipientUser of deliveryTargets) {
    let actionUrl = '';
    try {
      const { token } = createActionToken({
        userId: recipientUser.userId || recipientUser.username || recipientUser.email,
        email: recipientUser.email,
        phase: eventName,
        module: resolution.targetModule,
        orderId: normalizedOrderId,
        batchId: effectiveBatchId,
        scopeId,
        invoiceId,
        dispatchId,
        deliveryId,
        expectedStatus: destinationStage,
      });
      actionUrl = buildActionUrl(token, config.appUrl);
    } catch (tokErr) {
      lastError = tokErr.message;
      actionUrl = `${String(config.appUrl || '').replace(/\/$/, '')}/orders/${encodeURIComponent(normalizedOrderId)}`;
    }

    const template = generateEmailTemplate({
      event: eventName,
      orderId: normalizedOrderId,
      previousStage,
      newStage: destinationStage,
      recordData: mergedRecordData,
      extraDetails: mergedExtra,
      orderItems: itemsList,
      appUrl: config.appUrl,
      actionUrl,
      isTestMode: Boolean(config.testMode),
      originalRecipients: config.testMode ? resolution.recipients : [recipientUser.email],
    });

    const finalRecipients = config.testMode ? [config.testRecipient] : [recipientUser.email];
    const perUserKey = config.testMode
      ? `${baseIdempotencyKey}:TESTMODE`
      : `${baseIdempotencyKey}:${normalizeKeyPart(recipientUser.userId || recipientUser.email)}`;

    if (await isJobAlreadyProcessed(perUserKey, { storage })) {
      results.push({ email: recipientUser.email, status: 'duplicate' });
      continue;
    }

    if (!validation.valid) {
      await enqueueEmailJob({
        id: perUserKey,
        event: eventName,
        orderId: normalizedOrderId,
        previousStage,
        newStage: destinationStage,
        department: meta.department || resolution.targetModule,
        recipients: finalRecipients,
        subject: template.subject,
        html: template.html,
        text: template.text,
        error: validation.reason,
        storage,
        initialAttempts: 0,
      });
      anyFailed = true;
      lastError = validation.reason;
      results.push({ email: recipientUser.email, status: 'queued', reason: validation.reason });
      continue;
    }

    try {
      const sendRes = await sendFn({
        recipients: finalRecipients,
        subject: template.subject,
        html: template.html,
        text: template.text,
      });

      if (sendRes?.success) {
        await recordNotificationOutcome({
          id: perUserKey,
          event: eventName,
          orderId: normalizedOrderId,
          previousStage,
          newStage: destinationStage,
          department: meta.department || resolution.targetModule,
          recipients: finalRecipients,
          subject: template.subject,
          body: template.html,
          status: 'Sent',
          attempts: 1,
          storage,
        });
        results.push({ email: recipientUser.email, status: 'sent' });
      } else {
        const errMsg = sendRes?.error || 'SMTP send failed';
        await enqueueEmailJob({
          id: perUserKey,
          event: eventName,
          orderId: normalizedOrderId,
          previousStage,
          newStage: destinationStage,
          department: meta.department || resolution.targetModule,
          recipients: finalRecipients,
          subject: template.subject,
          html: template.html,
          text: template.text,
          error: errMsg,
          storage,
          initialAttempts: 1,
        });
        anyFailed = true;
        lastError = errMsg;
        results.push({ email: recipientUser.email, status: 'queued', error: errMsg });
      }
    } catch (err) {
      const errMsg = err?.message || 'Unexpected SMTP error';
      await enqueueEmailJob({
        id: perUserKey,
        event: eventName,
        orderId: normalizedOrderId,
        previousStage,
        newStage: destinationStage,
        department: meta.department || resolution.targetModule,
        recipients: finalRecipients,
        subject: template.subject,
        html: template.html,
        text: template.text,
        error: errMsg,
        storage,
        initialAttempts: 1,
      });
      anyFailed = true;
      lastError = errMsg;
      results.push({ email: recipientUser.email, status: 'queued', error: errMsg });
    }
  }

  // Record a batch-level marker row (never 'Pending' so cron never re-sends it as a duplicate email;
  // each failed recipient already has its own individual 'Pending' retry row).
  await recordNotificationOutcome({
    id: baseIdempotencyKey,
    event: eventName,
    orderId: normalizedOrderId,
    previousStage,
    newStage: destinationStage,
    department: meta.department || resolution.targetModule,
    recipients: resolution.recipients,
    subject: `[Batch Marker] ${meta.title || destinationStage} | ${normalizedOrderId}`,
    body: anyFailed ? `Queued/partial failure: ${lastError}` : `Dispatched to ${resolution.recipients.length} authorized user(s).`,
    status: anyFailed ? 'Skipped' : 'Sent',
    attempts: 1,
    error: anyFailed ? `Per-recipient retries queued: ${lastError}` : '',
    storage,
  });

  return {
    status: anyFailed ? 'queued' : 'sent',
    idempotencyKey: baseIdempotencyKey,
    targetModule: resolution.targetModule,
    recipientCount: resolution.recipients.length,
    results,
  };
}

/**
 * Safe awaited helper for business services.
 * Catches all errors so SMTP / queue failures NEVER roll back a committed business transaction.
 */
export function triggerEmailNotification(params) {
  return dispatchPhaseNotification(params).catch((err) => {
    console.error('[emailService] Non-fatal notification error:', err.message);
    return { status: 'error', error: err.message };
  });
}

export { EMAIL_EVENTS, PRIMARY_EMAIL_EVENTS };
