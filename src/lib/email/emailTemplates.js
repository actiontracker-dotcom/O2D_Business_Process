/**
 * Professional Mobile-Responsive HTML & Plain-Text Email Templates
 * for the 5 Primary Department-Entry Phases.
 *
 * Uses Approach C: Rich HTML notification emails with secure authenticated
 * action button linking to `/action/[token]` (never embeds unsafe JS forms).
 */

import { EVENT_METADATA, EMAIL_EVENTS } from './emailEvents.js';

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
  const n = Number(amount);
  if (amount === undefined || amount === null || Number.isNaN(n)) return '₹0.00';
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatCustomerName(rawName) {
  const trimmed = String(rawName || '').trim();
  if (!trimmed || ['n/a', 'null', 'undefined'].includes(trimmed.toLowerCase())) {
    return 'Customer Name Unavailable';
  }
  return trimmed;
}

function formatDisplayDateText(raw) {
  const s = String(raw || '').trim();
  if (!s) return '—';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [y, m, d] = s.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }
  return s;
}

function formatItemQty(item) {
  const qty = Number(
    item.qty ?? item.quantity ?? item.dispatchedQty ?? item.orderedQty ?? item.requiredQty ?? 0
  );
  const uom = String(item.uom || item.UOM || '').trim();
  const qtyStr = Number.isFinite(qty) ? qty.toLocaleString('en-IN') : '0';
  return uom ? `${qtyStr} ${uom}` : qtyStr;
}

function formatItemRate(item) {
  const rate = item.unitPrice ?? item.effectivePrice ?? item['Unit Price'] ?? 0;
  return formatMoney(rate);
}

function formatItemAmount(item) {
  let amt = item.totalAmount ?? item.basicAmount ?? item['Total Amount'] ?? item['Basic Amount'];
  if (amt === undefined || amt === null || Number.isNaN(Number(amt)) || Number(amt) === 0) {
    const qty = Number(item.qty ?? item.quantity ?? item.orderedQty ?? item.requiredQty ?? 0);
    const rate = Number(item.unitPrice ?? item.effectivePrice ?? item['Unit Price'] ?? 0);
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
  actionUrl = '',
  isTestMode = false,
  originalRecipients = [],
}) {
  const meta = EVENT_METADATA[event] || {
    title: `Action Required: ${newStage || 'Workflow Update'}`,
    phase: newStage || 'Update',
    department: newStage || 'O2D',
    actionLabel: 'Open Order Form',
    color: '#2563eb',
    description: `Order has entered ${newStage || 'a new'} stage.`,
  };

  const displayCustomerName = formatCustomerName(
    recordData.customerName || recordData.CustomerName || recordData['Customer Name']
  );
  const division = String(recordData.division || recordData.Division || '—').trim() || '—';
  const orderNumber = String(recordData.orderNumber || recordData.quotationNo || orderId || '—').trim();
  const orderDate = formatDisplayDateText(recordData.orderDate || recordData.OrderDate || new Date().toISOString().slice(0, 10));
  const batchId = String(extraDetails.batchId || recordData.scopeId || recordData.invoiceId || recordData.dispatchId || '').trim();
  const isPartial = Boolean(extraDetails.isPartial || recordData.fulfillmentMode === 'Partial' || recordData.mode === 'Partial');
  const displayAmount = extraDetails.batchAmount ?? recordData.scopeTotal ?? recordData.totalInvoiceAmount ?? recordData.totalOrderAmount ?? recordData.orderValue ?? 0;
  const remainingShortNote = extraDetails.remainingNote || '';
  const performedBy = String(extraDetails.user || recordData.updatedBy || 'System').trim();
  const changeTime = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const safeAppUrl = String(appUrl || '').replace(/\/$/, '');
  const primaryHref = actionUrl || `${safeAppUrl}/orders/${encodeURIComponent(orderId)}`;
  const actionLabel = meta.actionLabel || 'Open Action Form';

  const batchTag = batchId ? ` [${batchId.slice(0, 14)}]` : '';
  const baseSubject = `${meta.phase || meta.title}${batchTag} | ${displayCustomerName} (${orderNumber})`;
  const subject = isTestMode
    ? `[TEST MODE - Intended: ${originalRecipients.join(', ')}] ${baseSubject}`
    : baseSubject;

  const itemsList = Array.isArray(orderItems) && orderItems.length > 0
    ? orderItems
    : (Array.isArray(recordData.items) ? recordData.items : []);

  const rowsHtml = itemsList.length > 0
    ? itemsList.map((item, idx) => `
      <tr style="border-bottom: 1px solid #f1f5f9; ${idx % 2 === 1 ? 'background-color: #f8fafc;' : ''}">
        <td style="padding: 9px 10px; color: #64748b; font-size: 12px;">${idx + 1}</td>
        <td style="padding: 9px 10px; color: #0f172a; font-weight: 600; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px;">${escapeHtml(item.partNo || item['Part No'] || '—')}</td>
        <td style="padding: 9px 10px; color: #334155; font-size: 12px;">${escapeHtml(item.description || item.Description || '—')}</td>
        <td style="padding: 9px 10px; color: #0f172a; font-weight: 600; font-size: 12px; white-space: nowrap;">${escapeHtml(formatItemQty(item))}</td>
        <td style="padding: 9px 10px; color: #334155; font-size: 12px; white-space: nowrap;">${formatItemRate(item)}</td>
        <td style="padding: 9px 10px; color: #059669; font-weight: 600; font-size: 12px; white-space: nowrap;">${formatItemAmount(item)}</td>
      </tr>
    `).join('')
    : `<tr><td colspan="6" style="padding: 14px; text-align: center; color: #64748b; font-size: 12px;">No item details available for this batch.</td></tr>`;

  // Extra stage-specific detail rows (e.g. Transporter / LR / Vehicle for Delivery Ready)
  const extraRows = [];
  if (isPartial) {
    extraRows.push(['Fulfillment Mode', `Partial Batch${batchId ? ` (${batchId})` : ''}`]);
  }
  if (extraDetails.invoiceNumber || recordData.invoiceNumber) {
    extraRows.push(['Invoice Number', extraDetails.invoiceNumber || recordData.invoiceNumber]);
  }
  if (extraDetails.paymentType || recordData.paymentType) {
    extraRows.push(['Payment Terms Type', extraDetails.paymentType || recordData.paymentType]);
  }
  if (extraDetails.transporter || recordData.transporter) {
    extraRows.push(['Transporter', extraDetails.transporter || recordData.transporter]);
  }
  if (extraDetails.transportPayBy || recordData.transportPayBy) {
    extraRows.push(['Transport Pay By', extraDetails.transportPayBy || recordData.transportPayBy]);
  }
  if (extraDetails.transportAmount !== undefined && extraDetails.transportAmount !== null && extraDetails.transportAmount !== '') {
    extraRows.push(['Transport Amount', formatMoney(extraDetails.transportAmount)]);
  }
  if (extraDetails.lrNumber || recordData.lrNumber) {
    extraRows.push(['LR Number', extraDetails.lrNumber || recordData.lrNumber]);
  }
  if (extraDetails.vehicleNumber || recordData.vehicleNumber) {
    extraRows.push(['Vehicle Number', extraDetails.vehicleNumber || recordData.vehicleNumber]);
  }
  if (extraDetails.dispatchAddress || recordData.dispatchAddress) {
    extraRows.push(['Dispatch Address', extraDetails.dispatchAddress || recordData.dispatchAddress]);
  }

  const extraGridHtml = extraRows.length > 0
    ? `
      <table style="width: 100%; border-collapse: collapse; margin: 16px 0; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px;">
        <tbody>
          ${extraRows.map(([label, val]) => `
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 8px 12px; font-size: 12px; color: #64748b; width: 40%; font-weight: 600;">${escapeHtml(label)}</td>
              <td style="padding: 8px 12px; font-size: 12px; color: #0f172a; font-weight: 600;">${escapeHtml(val)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `
    : '';

  const testBannerHtml = isTestMode
    ? `
      <div style="background-color: #fef3c7; border: 1px solid #f59e0b; border-radius: 8px; padding: 12px 14px; margin-bottom: 18px;">
        <p style="margin: 0 0 4px 0; font-size: 12px; font-weight: 700; color: #92400e;">TEST MODE ACTIVE (EMAIL REDIRECTED)</p>
        <p style="margin: 0; font-size: 12px; color: #b45309;">Original Authorized Recipients: ${escapeHtml(originalRecipients.join(', '))}</p>
      </div>
    `
    : '';

  const remainingHtml = remainingShortNote
    ? `<div style="background-color: #fffbeb; border: 1px solid #fcd34d; border-radius: 8px; padding: 10px 14px; margin: 14px 0; font-size: 12px; color: #92400e;"><strong>Partial Fulfillment Note:</strong> ${escapeHtml(remainingShortNote)}</div>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(meta.title)}</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; margin: 0; padding: 20px; color: #334155;">
  <div style="max-width: 640px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.06);">
    <div style="background-color: ${meta.color}; padding: 22px 26px;">
      <p style="margin: 0; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: rgba(255,255,255,0.85); font-weight: 700;">Order to Deliver · ${escapeHtml(meta.department || 'O2D')}</p>
      <h1 style="margin: 6px 0 0 0; font-size: 19px; color: #ffffff; font-weight: 700;">${escapeHtml(meta.title)}</h1>
      <p style="margin: 4px 0 0 0; font-size: 13px; color: rgba(255,255,255,0.92);">${escapeHtml(meta.description)}</p>
    </div>

    <div style="padding: 24px 26px;">
      ${testBannerHtml}

      <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px;">
        <tr>
          <td style="padding: 6px 0; font-size: 12px; color: #64748b; width: 35%;">Customer</td>
          <td style="padding: 6px 0; font-size: 13px; color: #0f172a; font-weight: 700;">${escapeHtml(displayCustomerName)}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0; font-size: 12px; color: #64748b;">Order ID / Ref</td>
          <td style="padding: 6px 0; font-size: 13px; color: #0f172a; font-family: ui-monospace, SFMono-Regular, monospace; font-weight: 600;">${escapeHtml(orderId)} ${orderNumber && orderNumber !== orderId ? `(${escapeHtml(orderNumber)})` : ''}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0; font-size: 12px; color: #64748b;">Division · Order Date</td>
          <td style="padding: 6px 0; font-size: 13px; color: #0f172a;">${escapeHtml(division)} · ${escapeHtml(orderDate)}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0; font-size: 12px; color: #64748b;">${isPartial ? 'Batch Amount (GST Incl.)' : 'Order Amount (GST Incl.)'}</td>
          <td style="padding: 6px 0; font-size: 15px; color: #059669; font-weight: 700;">${formatMoney(displayAmount)}</td>
        </tr>
        <tr>
          <td style="padding: 6px 0; font-size: 12px; color: #64748b;">Stage Transition</td>
          <td style="padding: 6px 0; font-size: 12px; color: #334155;">${escapeHtml(previousStage || '—')} → <strong>${escapeHtml(newStage || meta.phase)}</strong></td>
        </tr>
        <tr>
          <td style="padding: 6px 0; font-size: 12px; color: #64748b;">Updated By · Time</td>
          <td style="padding: 6px 0; font-size: 12px; color: #334155;">${escapeHtml(performedBy)} · ${escapeHtml(changeTime)}</td>
        </tr>
      </table>

      ${remainingHtml}
      ${extraGridHtml}

      <h2 style="font-size: 13px; font-weight: 700; color: #0f172a; margin: 18px 0 8px 0;">${isPartial ? 'Selected Batch Items' : 'Order Line Items'} (${itemsList.length})</h2>
      <div style="overflow-x: auto; border: 1px solid #e2e8f0; border-radius: 8px;">
        <table style="width: 100%; border-collapse: collapse; text-align: left;">
          <thead>
            <tr style="background-color: #f1f5f9; border-bottom: 1px solid #cbd5e1; color: #475569; font-size: 11px; text-transform: uppercase;">
              <th style="padding: 8px 10px;">#</th>
              <th style="padding: 8px 10px;">Part No</th>
              <th style="padding: 8px 10px;">Description</th>
              <th style="padding: 8px 10px;">Qty</th>
              <th style="padding: 8px 10px;">Rate</th>
              <th style="padding: 8px 10px;">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>

      <div style="text-align: center; margin: 26px 0 12px 0;">
        <a href="${escapeHtml(primaryHref)}" style="display: inline-block; background-color: ${meta.color}; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 700; padding: 12px 26px; border-radius: 8px;">
          ${escapeHtml(actionLabel)} →
        </a>
      </div>
      <p style="text-align: center; margin: 8px 0 0 0; font-size: 11px; color: #64748b;">
        Login required · Authorized ${escapeHtml(meta.department || 'department')} users only · Opening this link will not modify any record until you submit the form.
      </p>
    </div>

    <div style="background-color: #f8fafc; border-top: 1px solid #e2e8f0; padding: 14px 26px; font-size: 11px; color: #64748b; text-align: center;">
      Automated notification from O2D Business Management System. Do not forward this email — action links are bound to your authorized account.
    </div>
  </div>
</body>
</html>`;

  const itemsText = itemsList.length > 0
    ? itemsList.map((item, idx) =>
      `${idx + 1}. ${item.partNo || item['Part No'] || '—'} | ${item.description || item.Description || '—'} | Qty: ${formatItemQty(item)} | Amt: ${formatItemAmount(item)}`
    ).join('\n')
    : 'No item details available.';

  const text = [
    `Order to Deliver — ${meta.title}`,
    `Customer: ${displayCustomerName}`,
    `Order ID: ${orderId} (${orderNumber})`,
    `Division: ${division} | Order Date: ${orderDate}`,
    `${isPartial ? 'Batch Amount' : 'Order Amount'} (GST Incl.): ${formatMoney(displayAmount)}`,
    `Stage: ${previousStage || '—'} -> ${newStage || meta.phase}`,
    remainingShortNote ? `Note: ${remainingShortNote}` : '',
    ...extraRows.map(([k, v]) => `${k}: ${v}`),
    '',
    'Items:',
    itemsText,
    '',
    `${actionLabel}: ${primaryHref}`,
    'Login required. Opening this link does not mutate data.',
  ].filter(Boolean).join('\n');

  return { subject, html, text, phase: meta.phase || newStage, module: meta.module || '' };
}

export { EMAIL_EVENTS };
