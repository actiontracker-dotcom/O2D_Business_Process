/**
 * HTML Email Template Generator
 * Constructs responsive HTML templates for all O2D business notification events.
 */

import { EVENT_METADATA } from './emailEvents';

function formatMoney(amount) {
  if (amount === undefined || amount === null || Number.isNaN(Number(amount))) return '₹0.00';
  return `₹${Number(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function generateEmailTemplate({
  event,
  orderId,
  recordData = {},
  extraDetails = {},
  appUrl = 'http://localhost:3000',
  isTestMode = false,
  originalRecipients = [],
}) {
  const meta = EVENT_METADATA[event] || {
    title: 'O2D Business Process Notification',
    color: '#3b82f6',
    description: 'System event update',
  };

  const customerName = recordData.customerName || recordData.CustomerName || 'N/A';
  const orderNumber = recordData.orderNumber || recordData.OrderNumber || orderId || 'N/A';
  const orderDate = recordData.orderDate || recordData.OrderDate || new Date().toISOString().slice(0, 10);
  const totalAmount = recordData.totalOrderAmount || recordData.totalInvoiceAmount || recordData.orderValue || recordData.paymentAmount || 0;
  const currentStatus = recordData.orderStatus || recordData.status || recordData.currentStage || 'Processing';
  const performedBy = extraDetails.user || recordData.createdBy || 'System';

  const orderLink = `${appUrl}/orders/${encodeURIComponent(orderId)}`;

  const subject = isTestMode
    ? `[TEST MODE - Intended: ${originalRecipients.join(', ')}] ${meta.title} - Order ${orderId}`
    : `[O2D] ${meta.title} - Order ${orderId}`;

  // Test mode alert header
  const testBannerHtml = isTestMode
    ? `
    <div style="background-color: #fef3c7; border: 1px solid #f59e0b; border-radius: 6px; padding: 12px 16px; margin-bottom: 20px; font-family: sans-serif;">
      <p style="margin: 0 0 4px 0; font-size: 13px; font-weight: bold; color: #92400e;">
        ⚠️ LOCALHOST TEST MODE ACTIVE (EMAIL REDIRECTED)
      </p>
      <p style="margin: 0; font-size: 12px; color: #b45309;">
        This email was redirected to your test address for verification.
        <br><strong>Original Intended Recipients:</strong> ${originalRecipients.join(', ')}
      </p>
    </div>
  `
    : '';

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${meta.title}</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #334155;">
  <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06); border: 1px solid #e2e8f0;">

    <!-- Header Bar -->
    <div style="background-color: ${meta.color}; padding: 24px 32px;">
      <h1 style="color: #ffffff; margin: 0; font-size: 20px; font-weight: 700; letter-spacing: -0.025em;">
        O2D Business Process
      </h1>
      <p style="color: rgba(255, 255, 255, 0.9); margin: 4px 0 0 0; font-size: 14px;">
        ${meta.title}
      </p>
    </div>

    <!-- Body Container -->
    <div style="padding: 32px;">
      ${testBannerHtml}

      <p style="font-size: 15px; line-height: 1.5; color: #475569; margin-top: 0;">
        ${meta.description}
      </p>

      <!-- Key Details Card -->
      <div style="background-color: #f1f5f9; border-radius: 8px; padding: 20px; margin: 24px 0;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500; width: 40%;">Order ID:</td>
            <td style="padding: 6px 0; color: #0f172a; font-weight: 700; font-family: monospace;">${orderId}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Customer Name:</td>
            <td style="padding: 6px 0; color: #0f172a; font-weight: 600;">${customerName}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Order Date:</td>
            <td style="padding: 6px 0; color: #334155;">${orderDate}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Amount / Value:</td>
            <td style="padding: 6px 0; color: #059669; font-weight: 700;">${formatMoney(totalAmount)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Current Status:</td>
            <td style="padding: 6px 0; color: #1e293b; font-weight: 600;">
              <span style="background-color: #e0f2fe; color: #0369a1; padding: 3px 8px; border-radius: 4px; font-size: 12px; text-transform: uppercase;">
                ${currentStatus}
              </span>
            </td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Action By:</td>
            <td style="padding: 6px 0; color: #334155;">${performedBy}</td>
          </tr>
        </table>
      </div>

      <!-- Call to Action Button -->
      <div style="text-align: center; margin-top: 32px; margin-bottom: 16px;">
        <a href="${orderLink}" target="_blank" style="display: inline-block; background-color: ${meta.color}; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 600; padding: 12px 28px; border-radius: 6px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);">
          View Order Details →
        </a>
      </div>
    </div>

    <!-- Footer -->
    <div style="background-color: #f8fafc; padding: 16px 32px; border-top: 1px solid #e2e8f0; text-align: center;">
      <p style="margin: 0; font-size: 12px; color: #94a3b8;">
        This is an automated notification from O2D Business Process Management System.
      </p>
    </div>
  </div>
</body>
</html>
  `;

  return { subject, html };
}
