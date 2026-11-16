/**
 * Centralized Email Notification Service
 * Main entry point for triggering event-based notifications across all O2D business modules.
 * Zero dependency on Google Sheets (Notification_Log / Activity_Log).
 */

import { getMailConfig, validateEmailConfig } from './emailConfig';
import { EMAIL_EVENTS } from './emailEvents';
import { resolveEmailRecipients } from './emailRecipients';
import { generateEmailTemplate } from './emailTemplates';
import { sendSmtpEmail } from './smtpClient';
import { enqueueEmailJob } from './emailQueue';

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

/**
 * Directly dispatches email to Resend, SendGrid, or Custom SMTP server.
 */
export async function sendDirectEmail({ recipients, subject, html }) {
  const config = getMailConfig();
  if (!config.enabled) {
    return { success: false, error: 'Email system disabled' };
  }

  // 1. Resend API
  if (config.resendApiKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.resendApiKey}`,
        'X-Entity-Ref-ID': subject.slice(0, 50),
      },
      body: JSON.stringify({
        from: config.from,
        to: recipients,
        subject,
        html,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Resend API Error (${res.status}): ${errText}`);
    }
    return { success: true, provider: 'Resend' };
  }

  // 2. SendGrid API
  if (config.sendgridApiKey) {
    const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.sendgridApiKey}`,
      },
      body: JSON.stringify({
        personalizations: [{ to: recipients.map((e) => ({ email: e })) }],
        from: { email: config.from },
        subject,
        content: [{ type: 'text/html', value: html }],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`SendGrid API Error (${res.status}): ${errText}`);
    }
    return { success: true, provider: 'SendGrid' };
  }

  // 3. Custom SMTP
  if (config.smtp.host) {
    return await sendSmtpEmail({
      smtp: config.smtp,
      from: config.from,
      recipients,
      subject,
      html,
    });
  }

  // 4. Fallback / Dev Warning
  console.warn('[emailService] Warning: No provider credentials set. Set RESEND_API_KEY, SENDGRID_API_KEY, or SMTP_HOST.');
  return { success: false, error: 'No email provider configured' };
}

/**
 * Main entry point for business modules to trigger email notifications.
 * Non-blocking: executes asynchronously so main business API routes return immediately.
 */
export function triggerEmailNotification({ event, orderId, recordData = {}, extraDetails = {} }) {
  const normalizedOrderId = String(orderId || '').trim();
  if (!normalizedOrderId || !event) return;

  const recordId = extraDetails.recordId || recordData.id || normalizedOrderId;
  const idempotencyKey = `${normalizedOrderId}_${event}_${recordId}`;

  // Idempotency check: skip duplicate triggers
  if (SENT_EVENTS_CACHE.has(idempotencyKey)) {
    console.log(`[emailService] Duplicate trigger skipped for idempotency key "${idempotencyKey}".`);
    return;
  }
  rememberEvent(idempotencyKey);

  // Execute asynchronously (non-blocking)
  setImmediate(async () => {
    try {
      const { valid, reason } = validateEmailConfig();
      if (!valid) {
        console.log(`[emailService] Email dispatch skipped: ${reason}`);
        return;
      }

      const config = getMailConfig();

      // 1. Resolve recipients
      const resolvedRecipients = await resolveEmailRecipients({ event, recordData });
      if (resolvedRecipients.length === 0) {
        console.warn(`[emailService] No recipients found for event ${event} on order ${normalizedOrderId}.`);
        return;
      }

      // 2. Handle Test Mode Redirection
      const finalRecipients = config.testMode ? [config.testRecipient] : resolvedRecipients;

      // 3. Render HTML Template
      const { subject, html } = generateEmailTemplate({
        event,
        orderId: normalizedOrderId,
        recordData,
        extraDetails,
        appUrl: config.appUrl,
        isTestMode: config.testMode,
        originalRecipients: resolvedRecipients,
      });

      // 4. Send Email
      const result = await sendDirectEmail({
        recipients: finalRecipients,
        subject,
        html,
      });

      if (result.success) {
        console.log(`[emailService] Successfully sent email for event ${event} (Order: ${normalizedOrderId}) via ${result.provider}.`);
      } else {
        // Enqueue job for cron retry
        await enqueueEmailJob({
          id: idempotencyKey,
          event,
          orderId: normalizedOrderId,
          recipients: finalRecipients,
          subject,
          html,
          error: result.error,
        });
      }
    } catch (err) {
      console.error(`[emailService] Error processing email notification for ${event}:`, err.message);
      // Enqueue job for background retry
      await enqueueEmailJob({
        id: idempotencyKey,
        event,
        orderId: normalizedOrderId,
        recipients: [config.testRecipient || 'admin@yourcompany.com'],
        subject: `[O2D] ${event} - Order ${normalizedOrderId}`,
        html: `<p>Failed email notification for event ${event}. Error: ${err.message}</p>`,
        error: err.message,
      });
    }
  });
}

export { EMAIL_EVENTS };
