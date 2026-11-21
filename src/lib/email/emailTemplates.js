/**
 * HTML Email Template Generator
 * Constructs responsive HTML and plain-text templates for all O2D stage transition events.
 */

import { EVENT_METADATA } from './emailEvents.js';

function escapeHtml(str) {
  if (str === undefined || str === null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatMoney(amount) {
  if (amount === undefined || amount === null || Number.isNaN(Number(amount))) return '₹0.00';
  return `₹${Number(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function generateEmailTemplate({
  event,
  orderId,
  previousStage = '',
  newStage = '',
  recordData = {},
  extraDetails = {},
  appUrl = 'https://o2-d-business-process.vercel.app',
  isTestMode = false,
  originalRecipients = [],
}) {
  const currentStage = newStage || recordData.orderStatus || recordData.status || recordData.currentStage || 'Processing';
  const prevStage = previousStage || extraDetails.previousStatus || recordData.previousStatus || '';

  const meta = EVENT_METADATA[event] || {
    title: currentStage === 'Delivered' ? 'Order Delivered' : `Order Moved to ${currentStage}`,
    color: '#3b82f6',
    description: `Order has transitioned to ${currentStage} stage.`,
  };

  const customerName = recordData.customerName || recordData.CustomerName || 'N/A';
  const orderNumber = recordData.orderNumber || recordData.OrderNumber || recordData.quotationNo || orderId || 'N/A';
  const orderDate = recordData.orderDate || recordData.OrderDate || new Date().toISOString().slice(0, 10);
  const totalAmount = recordData.totalOrderAmount || recordData.totalInvoiceAmount || recordData.orderValue || recordData.paymentAmount || 0;
  const performedBy = extraDetails.user || recordData.createdBy || 'System';
  const changeTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

  const safeAppUrl = appUrl.replace(/\/$/, '');
  const orderLink = `${safeAppUrl}/orders?orderId=${encodeURIComponent(orderId)}`;

  const subjectTitle = currentStage === 'Delivered' ? 'Order Delivered' : `Order Moved to ${currentStage}`;
  const subject = isTestMode
    ? `[TEST MODE - Intended: ${originalRecipients.join(', ')}] ${subjectTitle} | ${orderId}`
    : `${subjectTitle} | ${orderId}`;

  // Test mode alert header
  const testBannerHtml = isTestMode
    ? `
    <div style="background-color: #fef3c7; border: 1px solid #f59e0b; border-radius: 6px; padding: 12px 16px; margin-bottom: 20px; font-family: sans-serif;">
      <p style="margin: 0 0 4px 0; font-size: 13px; font-weight: bold; color: #92400e;">
        ⚠️ LOCALHOST TEST MODE ACTIVE (EMAIL REDIRECTED)
      </p>
      <p style="margin: 0; font-size: 12px; color: #b45309;">
        This email was redirected to your test address for verification.
        <br><strong>Original Intended Recipients:</strong> ${escapeHtml(originalRecipients.join(', '))}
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
  <title>${escapeHtml(subjectTitle)}</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #334155;">
  <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06); border: 1px solid #e2e8f0;">

    <!-- Header Bar -->
    <div style="background-color: ${meta.color}; padding: 24px 32px;">
      <h1 style="color: #ffffff; margin: 0; font-size: 20px; font-weight: 700; letter-spacing: -0.025em;">
        O2D Business Management System
      </h1>
      <p style="color: rgba(255, 255, 255, 0.9); margin: 4px 0 0 0; font-size: 14px;">
        ${escapeHtml(subjectTitle)}
      </p>
    </div>

    <!-- Body Container -->
    <div style="padding: 32px;">
      ${testBannerHtml}

      <p style="font-size: 15px; line-height: 1.5; color: #475569; margin-top: 0;">
        Order <strong>${escapeHtml(orderId)}</strong> for <strong>${escapeHtml(customerName)}</strong> has successfully moved to the <strong>${escapeHtml(currentStage)}</strong> stage.
      </p>

      <!-- Key Details Card -->
      <div style="background-color: #f1f5f9; border-radius: 8px; padding: 20px; margin: 24px 0;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500; width: 40%;">Order ID:</td>
            <td style="padding: 6px 0; color: #0f172a; font-weight: 700; font-family: monospace;">${escapeHtml(orderId)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Customer Name:</td>
            <td style="padding: 6px 0; color: #0f172a; font-weight: 600;">${escapeHtml(customerName)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Quotation / PO No:</td>
            <td style="padding: 6px 0; color: #334155;">${escapeHtml(orderNumber)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Order Date:</td>
            <td style="padding: 6px 0; color: #334155;">${escapeHtml(orderDate)}</td>
          </tr>
          ${prevStage ? `
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Previous Stage:</td>
            <td style="padding: 6px 0; color: #64748b;">${escapeHtml(prevStage)}</td>
          </tr>` : ''}
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">New Stage:</td>
            <td style="padding: 6px 0; color: #1e293b; font-weight: 600;">
              <span style="background-color: #e0f2fe; color: #0369a1; padding: 3px 8px; border-radius: 4px; font-size: 12px; text-transform: uppercase;">
                ${escapeHtml(currentStage)}
              </span>
            </td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Order Value:</td>
            <td style="padding: 6px 0; color: #059669; font-weight: 700;">${formatMoney(totalAmount)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Updated Date &amp; Time:</td>
            <td style="padding: 6px 0; color: #334155;">${escapeHtml(changeTime)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Updated By:</td>
            <td style="padding: 6px 0; color: #334155;">${escapeHtml(performedBy)}</td>
          </tr>
        </table>
      </div>

      <!-- Call to Action Button -->
      <div style="text-align: center; margin-top: 32px; margin-bottom: 16px;">
        <a href="${orderLink}" target="_blank" style="display: inline-block; background-color: ${meta.color}; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 600; padding: 12px 28px; border-radius: 6px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);">
          View Order Details
        </a>
      </div>
    </div>

    <!-- Footer -->
    <div style="background-color: #f8fafc; padding: 16px 32px; border-top: 1px solid #e2e8f0; text-align: center;">
      <p style="margin: 0; font-size: 12px; color: #94a3b8;">
        This is an automated stage transition notification from O2D Business Management System.
      </p>
    </div>
  </div>
</body>
</html>
  `;

  const text = `O2D Business Management System
${subjectTitle}
Order ID: ${orderId}
Customer Name: ${customerName}
Order Number: ${orderNumber}
Order Date: ${orderDate}
${prevStage ? `Previous Stage: ${prevStage}\n` : ''}New Stage: ${currentStage}
Order Value: ${formatMoney(totalAmount)}
Updated Date & Time: ${changeTime}
Updated By: ${performedBy}

View Order Details: ${orderLink}`;

  return { subject, html, text };
}

