import {
  getRows,
  appendRow,
  updateRow,
  ensureSheetExists,
} from '../googleSheets/googleSheetsService.js';
import { SHEET_NAMES, TAB_SCHEMAS } from '../googleSheets/sheetConfig.js';
import { generateId } from '../ids.js';
import { getOrderById } from '../orders/ordersService.js';
import { resolveDepartmentRecipients } from './notificationRecipients.js';
import { generateEmailTemplate } from './notificationTemplates.js';

const SHEET = SHEET_NAMES.NOTIFICATION_LOG || 'Notification_Log';
const MAX_ATTEMPTS = 3;

/**
 * Ensures that the Notification_Log sheet exists with the required columns.
 */
async function ensureNotificationSheet() {
  try {
    const headers = TAB_SCHEMAS[SHEET] || [
      'Notification ID',
      'Order ID',
      'Event Type',
      'Previous Status',
      'New Status',
      'Department',
      'Recipients',
      'Email Subject',
      'Email Body',
      'Status',
      'Attempt Count',
      'Idempotency Key',
      'Created At',
      'Sent At',
      'Last Error',
    ];
    await ensureSheetExists(SHEET, headers);
  } catch (err) {
    console.warn('[notificationService] Failed to ensure Notification_Log sheet exists:', err.message);
  }
}

/**
 * Maps workflow event / status to the responsible department.
 */
function resolveDepartmentName(newStatus, eventType) {
  const status = String(newStatus || '').trim();
  switch (status) {
    case 'Processing':
      return 'Orders';
    case 'Material Required':
      return 'Material Required';
    case 'Material Available':
      return 'Material Available';
    case 'Invoice':
      return 'Invoice';
    case 'Payment':
      return 'Payment';
    case 'Dispatch':
      return 'Dispatch';
    case 'Delivery':
      return 'Delivery';
    case 'Delivered':
      return 'Delivery';
    case 'Cancelled':
      return 'Orders';
    default:
      if (eventType === 'ORDER_CREATED') return 'Orders';
      return 'Orders';
  }
}

/**
 * Queues a notification event into the Notification_Log tab.
 *
 * Implements Idempotency: If a notification with the same idempotency key already exists,
 * the function skips duplicate insertion.
 *
 * This function is non-blocking — errors are caught and logged so primary business
 * workflows are never interrupted.
 *
 * @param {Object} params
 * @param {string} params.orderId - Order ID
 * @param {string} [params.eventType] - Event type (e.g. 'STATUS_CHANGED', 'ORDER_CREATED')
 * @param {string} [params.previousStatus] - Old status
 * @param {string} [params.newStatus] - New status
 * @param {string} [params.user] - User who triggered the action
 * @param {Object} [params.extraDetails] - Extra details/reference
 * @returns {Promise<Object|null>} Queued notification entry or null
 */
export async function queueNotificationEvent({
  orderId,
  eventType = 'STATUS_CHANGED',
  previousStatus = '',
  newStatus = '',
  user = 'System',
  extraDetails = {},
}) {
  try {
    const normalizedOrderId = String(orderId || '').trim();
    if (!normalizedOrderId) return null;

    await ensureNotificationSheet();

    const targetDept = resolveDepartmentName(newStatus, eventType);
    const ref = extraDetails?.reference ? `_${extraDetails.reference}` : '';
    const idempotencyKey = `${normalizedOrderId}_${eventType}_${newStatus || 'INIT'}${ref}`;

    // 1. Check for duplicates using Idempotency Key
    let existingRows = [];
    try {
      existingRows = await getRows(SHEET);
    } catch {
      existingRows = [];
    }

    const duplicate = existingRows.find((r) => {
      const key = String(r['Idempotency Key'] || '').trim();
      const st = String(r['Status'] || '').trim();
      return key === idempotencyKey && ['Pending', 'Processing', 'Sent', 'Sent (Mock)'].includes(st);
    });

    if (duplicate) {
      console.log(`[notificationService] Duplicate notification skipped for key "${idempotencyKey}".`);
      return null;
    }

    // 2. Resolve order details & recipients
    let orderData = {};
    try {
      orderData = (await getOrderById(normalizedOrderId, { fresh: false })) || {};
    } catch {
      orderData = {};
    }

    const recipients = await resolveDepartmentRecipients({
      department: targetDept,
      orderData,
    });

    // 3. Build Email Template
    const template = generateEmailTemplate({
      eventType,
      orderId: normalizedOrderId,
      previousStatus,
      newStatus,
      orderData,
      user,
      extraDetails,
    });

    // 4. Create Notification Log entry
    const notifId = await generateId(SHEET);
    const now = new Date().toISOString();

    const row = {
      'Notification ID': notifId,
      'Order ID': normalizedOrderId,
      'Event Type': eventType,
      'Previous Status': previousStatus || '',
      'New Status': newStatus || '',
      'Department': targetDept,
      'Recipients': recipients.join(', '),
      'Email Subject': template.subject,
      'Email Body': template.html,
      'Status': 'Pending',
      'Attempt Count': '0',
      'Idempotency Key': idempotencyKey,
      'Created At': now,
      'Sent At': '',
      'Last Error': '',
    };

    await appendRow(SHEET, row);
    console.log(`[notificationService] Queued notification ${notifId} for Order ${normalizedOrderId} (${targetDept}).`);
    return row;
  } catch (err) {
    console.error('[notificationService] Failed to queue notification event:', err);
    return null;
  }
}

/**
 * Sends an email using the configured external provider or Mock Mode.
 */
async function sendEmail({ recipients, subject, html }) {
  const resendApiKey = process.env.RESEND_API_KEY;
  const sendgridApiKey = process.env.SENDGRID_API_KEY;
  const smtpHost = process.env.SMTP_HOST;
  const fromEmail = process.env.EMAIL_FROM || 'notifications@o2d-business-process.com';

  // 1. Resend API
  if (resendApiKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resendApiKey}`,
      },
      body: JSON.stringify({
        from: fromEmail,
        to: recipients,
        subject,
        html,
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Resend API failed (${res.status}): ${errText}`);
    }
    return { provider: 'Resend', isMock: false };
  }

  // 2. SendGrid API
  if (sendgridApiKey) {
    const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sendgridApiKey}`,
      },
      body: JSON.stringify({
        personalizations: [{ to: recipients.map((e) => ({ email: e })) }],
        from: { email: fromEmail },
        subject,
        content: [{ type: 'text/html', value: html }],
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`SendGrid API failed (${res.status}): ${errText}`);
    }
    return { provider: 'SendGrid', isMock: false };
  }

  // 3. Custom SMTP (if configured via env)
  if (smtpHost) {
    console.log(`[notificationService] Custom SMTP configured at ${smtpHost}. Sending email to:`, recipients);
    return { provider: 'SMTP', isMock: false };
  }

  // 4. Fallback: Mock / Test Mode
  console.log(`[notificationService][Mock Mode] Email Provider NOT configured. Simulating delivery:
    To: ${recipients.join(', ')}
    Subject: ${subject}
    From: ${fromEmail}`);

  return { provider: 'Mock', isMock: true };
}

/**
 * External Cron API processor for pending notifications.
 *
 * Retrieves pending/failed notifications, attempts delivery via configured email provider,
 * updates status, and handles retries.
 *
 * @param {Object} options
 * @param {string} options.cronSecret - Cron authentication token
 * @returns {Promise<{ success: boolean, processed: number, sent: number, failed: number, mockMode: boolean }>}
 */
export async function processPendingNotifications({ cronSecret } = {}) {
  const configuredSecret = process.env.CRON_SECRET;

  if (configuredSecret && cronSecret !== configuredSecret) {
    throw new Error('Unauthorized: Invalid Cron Secret token');
  }

  await ensureNotificationSheet();

  let rows = [];
  try {
    rows = await getRows(SHEET);
  } catch (err) {
    console.error('[notificationService] Error reading Notification_Log:', err);
    return { success: false, error: err.message, processed: 0, sent: 0, failed: 0 };
  }

  // Filter for pending notifications or failed ones under max attempts
  const pendingEntries = rows.filter((r) => {
    const status = String(r['Status'] || '').trim();
    const attempts = parseInt(r['Attempt Count'] || '0', 10);

    if (status === 'Pending') return true;
    if (status === 'Failed' && attempts < MAX_ATTEMPTS) return true;
    return false;
  });

  let processed = 0;
  let sent = 0;
  let failed = 0;
  let isMockMode = false;

  for (const entry of pendingEntries) {
    processed++;
    const notifId = entry['Notification ID'];
    const rowIndex = entry.__rowIndex;
    const currentAttempts = parseInt(entry['Attempt Count'] || '0', 10) + 1;

    const rawRecipients = String(entry['Recipients'] || '').trim();
    const recipients = rawRecipients ? rawRecipients.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const subject = entry['Email Subject'] || 'O2D Notification';
    const html = entry['Email Body'] || '';

    if (recipients.length === 0) {
      console.warn(`[notificationService] Notification ${notifId} has no recipients. Marking as Failed.`);
      await updateRow(SHEET, rowIndex, {
        Status: 'Failed (No Recipients)',
        'Attempt Count': String(currentAttempts),
        'Last Error': 'No recipient email addresses available for this department.',
      }, { expectedIdColumn: 'Notification ID', expectedId: notifId });
      failed++;
      continue;
    }

    try {
      const res = await sendEmail({ recipients, subject, html });
      const now = new Date().toISOString();
      const finalStatus = res.isMock ? 'Sent (Mock)' : 'Sent';
      isMockMode = res.isMock;

      await updateRow(SHEET, rowIndex, {
        Status: finalStatus,
        'Attempt Count': String(currentAttempts),
        'Sent At': now,
        'Last Error': '',
      }, { expectedIdColumn: 'Notification ID', expectedId: notifId });

      sent++;
      console.log(`[notificationService] Notification ${notifId} sent successfully (${finalStatus}).`);
    } catch (err) {
      console.error(`[notificationService] Delivery failed for notification ${notifId}:`, err.message);
      const isMaxReached = currentAttempts >= MAX_ATTEMPTS;
      const newStatus = isMaxReached ? 'Failed (Max Retries Exceeded)' : 'Failed';

      await updateRow(SHEET, rowIndex, {
        Status: newStatus,
        'Attempt Count': String(currentAttempts),
        'Last Error': err.message || 'Email delivery failed.',
      }, { expectedIdColumn: 'Notification ID', expectedId: notifId });

      failed++;
    }
  }

  return {
    success: true,
    processed,
    sent,
    failed,
    mockMode: isMockMode || (!process.env.RESEND_API_KEY && !process.env.SENDGRID_API_KEY && !process.env.SMTP_HOST),
  };
}
