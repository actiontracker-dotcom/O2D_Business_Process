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

function formatCustomerName(rawName) {
  if (rawName === undefined || rawName === null) return 'Customer Name Unavailable';
  const trimmed = String(rawName).trim();
  if (!trimmed || trimmed.toUpperCase() === 'N/A' || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') {
    return 'Customer Name Unavailable';
  }
  return trimmed;
}

function formatItemQty(item) {
  const qty = (item.orderedQty !== undefined && item.orderedQty !== null)
    ? Number(item.orderedQty)
    : ((item.requiredQty !== undefined && item.requiredQty !== null) ? Number(item.requiredQty) : 0);
  const uom = (item.uom || item.UOM || '').trim();
  const qtyStr = Number.isNaN(qty) ? '0' : qty.toLocaleString('en-IN');
  return uom ? `${qtyStr} ${uom}` : qtyStr;
}

function formatItemRate(item) {
  const rate = item.unitPrice || item.effectivePrice || item['Unit Price'] || 0;
  return formatMoney(rate);
}

function formatItemAmount(item) {
  let amt = item.totalAmount || item.basicAmount || item['Total Amount'] || item['Basic Amount'];
  if (amt === undefined || amt === null || Number.isNaN(Number(amt)) || Number(amt) === 0) {
    const qty = (item.orderedQty !== undefined && item.orderedQty !== null) ? Number(item.orderedQty) : Number(item.requiredQty || 0);
    const rate = Number(item.unitPrice || item.effectivePrice || 0);
    amt = qty * rate;
  }
  return formatMoney(amt);
}

export function generateEmailTemplate({
  event,
  orderId,
  previousStage = '',
  newStage = '',
  recordData = {},
  extraDetails = {},
  orderItems = [],
  appUrl = 'https://o2-d-business-process.vercel.app',
  isTestMode = false,
  originalRecipients = [],
}) {
  const currentStage = newStage || recordData.orderStatus || recordData.status || recordData.currentStage || 'Processing';
  const prevStage = previousStage || extraDetails.previousStatus || recordData.previousStatus || '';

  const meta = EVENT_METADATA[event] || {
    title: currentStage === 'Delivered' ? 'Order Delivered' : (currentStage === 'Cancelled' ? 'Order Cancelled' : `Order Moved to ${currentStage}`),
    color: '#3b82f6',
    description: `Order has transitioned to ${currentStage} stage.`,
  };

  const rawCustomerName = recordData.customerName || recordData.CustomerName || recordData['Customer Name'] || '';
  const displayCustomerName = formatCustomerName(rawCustomerName);
  const division = recordData.division || recordData.Division || recordData['Division'] || '—';

  const orderNumber = recordData.orderNumber || recordData.OrderNumber || recordData.quotationNo || orderId || 'N/A';
  const orderDate = recordData.orderDate || recordData.OrderDate || new Date().toISOString().slice(0, 10);
  const totalAmount = recordData.totalOrderAmount || recordData.totalInvoiceAmount || recordData.orderValue || recordData.paymentAmount || 0;
  const performedBy = extraDetails.user || recordData.createdBy || 'System';
  const changeTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

  const safeAppUrl = appUrl.replace(/\/$/, '');
  const orderLink = `${safeAppUrl}/orders?orderId=${encodeURIComponent(orderId)}`;

  const subjectTitle = currentStage === 'Delivered'
    ? 'Order Delivered'
    : (currentStage === 'Cancelled' ? 'Order Cancelled' : `Order Moved to ${currentStage}`);

  const baseSubject = `${subjectTitle} | ${displayCustomerName}`;
  const subject = isTestMode
    ? `[TEST MODE - Intended: ${originalRecipients.join(', ')}] ${baseSubject}`
    : baseSubject;

  // Resolve items list
  const itemsList = (orderItems && orderItems.length > 0)
    ? orderItems
    : (Array.isArray(recordData.items) && recordData.items.length > 0
      ? recordData.items
      : (Array.isArray(recordData.orderItems) && recordData.orderItems.length > 0 ? recordData.orderItems : []));

  let itemsTableHtml = '';
  let itemsText = 'Order Parts / Items:\nNo item details available for this order';

  if (itemsList && itemsList.length > 0) {
    const rowsHtml = itemsList.map((item, index) => {
      const partNo = escapeHtml(item.partNo || item['Part No'] || '—');
      const desc = escapeHtml(item.description || item['Description'] || '—');
      const qtyStr = escapeHtml(formatItemQty(item));
      const rateStr = formatItemRate(item);
      const amountStr = formatItemAmount(item);

      return `
        <tr style="border-bottom: 1px solid #f1f5f9; ${index % 2 === 1 ? 'background-color: #fafafa;' : ''}">
          <td style="padding: 10px 12px; color: #64748b; font-weight: 500;">${index + 1}</td>
          <td style="padding: 10px 12px; color: #0f172a; font-weight: 600; font-family: monospace;">${partNo}</td>
          <td style="padding: 10px 12px; color: #334155;">${desc}</td>
          <td style="padding: 10px 12px; color: #334155; text-align: right; white-space: nowrap;">${qtyStr}</td>
          <td style="padding: 10px 12px; color: #334155; text-align: right; white-space: nowrap;">${rateStr}</td>
          <td style="padding: 10px 12px; color: #059669; font-weight: 600; text-align: right; white-space: nowrap;">${amountStr}</td>
        </tr>
      `;
    }).join('');

    itemsTableHtml = `
      <div style="overflow-x: auto; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px;">
        <table style="width: 100%; border-collapse: collapse; font-size: 13px; text-align: left;">
          <thead>
            <tr style="background-color: #f1f5f9; border-bottom: 1px solid #cbd5e1; color: #475569; font-weight: 600;">
              <th style="padding: 10px 12px; width: 5%;">#</th>
              <th style="padding: 10px 12px; width: 22%;">Part Number</th>
              <th style="padding: 10px 12px; width: 33%;">Description</th>
              <th style="padding: 10px 12px; width: 12%; text-align: right;">Quantity</th>
              <th style="padding: 10px 12px; width: 13%; text-align: right;">Rate</th>
              <th style="padding: 10px 12px; width: 15%; text-align: right;">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>
    `;

    itemsText = 'Order Parts / Items:\n' + itemsList.map((item, idx) => (
      `${idx + 1}. Part No: ${item.partNo || item['Part No'] || '—'} | Desc: ${item.description || item['Description'] || '—'} | Qty: ${formatItemQty(item)} | Rate: ${formatItemRate(item)} | Amount: ${formatItemAmount(item)}`
    )).join('\n');
  } else {
    itemsTableHtml = `
      <div style="background-color: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 8px; padding: 16px; text-align: center; color: #64748b; font-size: 13px;">
        No item details available for this order
      </div>
    `;
  }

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
        Order to deliver
      </h1>
      <p style="color: rgba(255, 255, 255, 0.9); margin: 4px 0 0 0; font-size: 14px;">
        ${escapeHtml(subjectTitle)}
      </p>
    </div>

    <!-- Body Container -->
    <div style="padding: 32px;">
      ${testBannerHtml}

      <p style="font-size: 15px; line-height: 1.5; color: #475569; margin-top: 0;">
        Order <strong>${escapeHtml(orderId)}</strong> for <strong>${escapeHtml(displayCustomerName)}</strong> has successfully moved to the <strong>${escapeHtml(currentStage)}</strong> stage.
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
            <td style="padding: 6px 0; color: #0f172a; font-weight: 600;">${escapeHtml(displayCustomerName)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b; font-weight: 500;">Division:</td>
            <td style="padding: 6px 0; color: #334155; font-weight: 600;">${escapeHtml(division)}</td>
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

      <!-- Order Parts / Items Section -->
      <div style="margin: 28px 0 24px 0;">
        <h3 style="font-size: 15px; font-weight: 700; color: #1e293b; margin: 0 0 12px 0;">
          Order Parts / Items
        </h3>
        ${itemsTableHtml}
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
        This is an automated stage transition notification from Order to deliver.
      </p>
    </div>
  </div>
</body>
</html>
  `;

  const text = `Order to deliver
${subjectTitle}
Order ID: ${orderId}
Customer Name: ${displayCustomerName}
Division: ${division}
Order Number: ${orderNumber}
Order Date: ${orderDate}
${prevStage ? `Previous Stage: ${prevStage}\n` : ''}New Stage: ${currentStage}
Order Value: ${formatMoney(totalAmount)}
Updated Date & Time: ${changeTime}
Updated By: ${performedBy}

${itemsText}

View Order Details: ${orderLink}`;

  return { subject, html, text };
}
