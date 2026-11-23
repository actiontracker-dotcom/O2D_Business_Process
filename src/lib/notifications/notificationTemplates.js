/**
 * Centralized Email Templates for O2D Workflow Stage Events.
 */

function getAppUrl() {
  return process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
}

function formatCurrency(amount) {
  if (amount === undefined || amount === null || amount === '') return 'N/A';
  const num = Number(amount);
  if (isNaN(num)) return String(amount);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(num);
}

/**
 * Common HTML Wrapper layout.
 */
function wrapHtmlLayout({ title, badgeText, badgeBg, contentHtml, orderId, appUrl }) {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 0; color: #1e293b; }
    .container { max-width: 600px; margin: 20px auto; background: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1); border: 1px solid #e2e8f0; }
    .header { background: #0f172a; color: #ffffff; padding: 24px; text-align: left; }
    .header h1 { margin: 0; font-size: 20px; font-weight: 600; letter-spacing: -0.025em; }
    .header p { margin: 4px 0 0 0; color: #94a3b8; font-size: 13px; }
    .body { padding: 24px; }
    .badge { display: inline-block; padding: 6px 12px; border-radius: 9999px; font-size: 12px; font-weight: 600; text-transform: uppercase; background: ${badgeBg || '#3b82f6'}; color: #ffffff; margin-bottom: 16px; }
    .details-table { width: 100%; border-collapse: collapse; margin: 20px 0; background: #f8fafc; border-radius: 6px; overflow: hidden; border: 1px solid #f1f5f9; }
    .details-table td { padding: 12px 16px; font-size: 14px; border-bottom: 1px solid #e2e8f0; }
    .details-table tr:last-child td { border-bottom: none; }
    .label { font-weight: 600; color: #64748b; width: 35%; }
    .value { color: #0f172a; font-weight: 500; }
    .btn { display: inline-block; padding: 12px 24px; background-color: #2563eb; color: #ffffff !important; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px; margin-top: 16px; }
    .footer { background: #f1f5f9; padding: 16px 24px; text-align: center; font-size: 12px; color: #64748b; border-top: 1px solid #e2e8f0; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>Order to deliver</h1>
      <p>Order Notification Service</p>
    </div>
    <div class="body">
      <div class="badge">${badgeText}</div>
      ${contentHtml}
      <div style="text-align: center; margin-top: 24px;">
        <a href="${appUrl}/orders?orderId=${encodeURIComponent(orderId || '')}" class="btn">View Order Details in Order to deliver</a>
      </div>
    </div>
    <div class="footer">
      <p>This is an automated notification from Order to deliver. Please do not reply directly to this email.</p>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Generates Subject, HTML, and Text body for a given notification event.
 *
 * @param {Object} params
 * @param {string} params.eventType - e.g. 'ORDER_CREATED', 'STATUS_CHANGED', etc.
 * @param {string} params.orderId - Order ID
 * @param {string} params.previousStatus - Previous lifecycle status
 * @param {string} params.newStatus - New lifecycle status
 * @param {Object} [params.orderData] - Order record data
 * @param {string} [params.user] - User who triggered the event
 * @param {Object} [params.extraDetails] - Additional metadata
 * @returns {{ subject: string, html: string, text: string }}
 */
export function generateEmailTemplate({
  eventType,
  orderId,
  previousStatus,
  newStatus,
  orderData = {},
  user = 'System',
  extraDetails = {},
}) {
  const appUrl = getAppUrl();
  const customerName = orderData.customerName || orderData['Customer Name'] || 'Valued Customer';
  const orderDate = orderData.orderDate || orderData['Order Date'] || 'N/A';
  const totalAmount = orderData.totalOrderAmount || orderData['Total Order Amount'] || orderData.orderValue || orderData['Order Value'];
  const formattedAmount = formatCurrency(totalAmount);

  let subject = `[O2D Notification] Order ${orderId} Update`;
  let badgeText = newStatus || 'NOTIFICATION';
  let badgeBg = '#3b82f6';
  let actionRequired = 'Review order details and process next workflow action.';
  let mainMessage = `<p>Order <strong>${orderId}</strong> for <strong>${customerName}</strong> has been updated.</p>`;

  switch (newStatus) {
    case 'Processing':
      if (previousStatus === 'Material Required') {
        subject = `[O2D Notification] Material Available: Order ${orderId} (${customerName})`;
        badgeText = 'MATERIAL AVAILABLE';
        badgeBg = '#10b981';
        actionRequired = 'Material is now available. Order is ready to create an Invoice.';
        mainMessage = `<p>Stock shortage for Order <strong>${orderId}</strong> has been resolved. The order is now in <strong>Processing</strong> stage and ready for Invoice creation.</p>`;
      } else {
        subject = `[O2D Notification] New Order Created: ${orderId} (${customerName})`;
        badgeText = 'NEW ORDER';
        badgeBg = '#3b82f6';
        actionRequired = 'Orders Department to review order items and verify stock requirement.';
        mainMessage = `<p>A new order <strong>${orderId}</strong> has been created in the O2D system for <strong>${customerName}</strong>.</p>`;
      }
      break;

    case 'Material Required':
      subject = `[O2D Notification] Material Required: Order ${orderId} (${customerName})`;
      badgeText = 'MATERIAL REQUIRED';
      badgeBg = '#8b5cf6';
      actionRequired = 'Material / Purchase Department to create Material Request (MR) and arrange inventory.';
      mainMessage = `<p>Order <strong>${orderId}</strong> requires material arrangement. Stock shortage identified during inventory check.</p>`;
      break;

    case 'Invoice':
      subject = `[O2D Notification] Invoice Stage: Order ${orderId} (${customerName})`;
      badgeText = 'INVOICE STAGE';
      badgeBg = '#2563eb';
      actionRequired = 'Invoice Department to generate invoice and send to Payment stage.';
      mainMessage = `<p>Order <strong>${orderId}</strong> is ready for invoicing or an invoice has been generated.</p>`;
      break;

    case 'Payment':
      subject = `[O2D Notification] Payment Verification Needed: Order ${orderId} (${customerName})`;
      badgeText = 'PAYMENT STAGE';
      badgeBg = '#06b6d4';
      actionRequired = 'Accounts / Payment Department to record and verify payment against Invoice.';
      mainMessage = `<p>Order <strong>${orderId}</strong> has moved to the Payment stage. Please verify receipt of payment.</p>`;
      break;

    case 'Dispatch':
      subject = `[O2D Notification] Dispatch Ready: Order ${orderId} (${customerName})`;
      badgeText = 'DISPATCH STAGE';
      badgeBg = '#6366f1';
      actionRequired = 'Dispatch / Logistics Department to prepare package, transporter details, and complete dispatch.';
      mainMessage = `<p>Payment for Order <strong>${orderId}</strong> has been verified. The order is now eligible for Dispatch.</p>`;
      break;

    case 'Delivery':
      subject = `[O2D Notification] Delivery In Progress: Order ${orderId} (${customerName})`;
      badgeText = 'DELIVERY STAGE';
      badgeBg = '#14b8a6';
      actionRequired = 'Delivery Department to confirm delivery receipt and upload Proof of Delivery (POD).';
      mainMessage = `<p>Order <strong>${orderId}</strong> has been dispatched and is currently in the Delivery stage.</p>`;
      break;

    case 'Delivered':
      subject = `[O2D Notification] Order Delivered: ${orderId} (${customerName})`;
      badgeText = 'DELIVERED';
      badgeBg = '#059669';
      actionRequired = 'No further action required. Order completed successfully.';
      mainMessage = `<p>Order <strong>${orderId}</strong> has been successfully delivered to <strong>${customerName}</strong>.</p>`;
      break;

    case 'Cancelled':
      subject = `[O2D Notification] Order Cancelled: ${orderId} (${customerName})`;
      badgeText = 'CANCELLED';
      badgeBg = '#e11d48';
      actionRequired = 'Order has been cancelled.';
      mainMessage = `<p>Order <strong>${orderId}</strong> has been marked as <strong>Cancelled</strong> by ${user}.</p>`;
      break;

    default:
      if (eventType === 'ORDER_CREATED') {
        subject = `[O2D Notification] New Order Created: ${orderId} (${customerName})`;
        badgeText = 'NEW ORDER';
        badgeBg = '#3b82f6';
        actionRequired = 'Orders Department to review and process order.';
      }
      break;
  }

  const division = orderData.division || orderData['Division'] || '—';

  const contentHtml = `
    ${mainMessage}
    <table class="details-table">
      <tr>
        <td class="label">Order ID</td>
        <td class="value"><strong>${orderId}</strong></td>
      </tr>
      <tr>
        <td class="label">Customer Name</td>
        <td class="value">${customerName}</td>
      </tr>
      <tr>
        <td class="label">Division</td>
        <td class="value">${division}</td>
      </tr>
      <tr>
        <td class="label">Order Date</td>
        <td class="value">${orderDate}</td>
      </tr>
      <tr>
        <td class="label">Total Amount</td>
        <td class="value">${formattedAmount}</td>
      </tr>
      ${previousStatus ? `<tr><td class="label">Previous Stage</td><td class="value">${previousStatus}</td></tr>` : ''}
      <tr>
        <td class="label">Current Stage</td>
        <td class="value"><strong>${newStatus || 'Processing'}</strong></td>
      </tr>
      <tr>
        <td class="label">Action Required</td>
        <td class="value" style="color: #2563eb;">${actionRequired}</td>
      </tr>
      <tr>
        <td class="label">Updated By</td>
        <td class="value">${user || 'System'}</td>
      </tr>
    </table>
  `;

  const html = wrapHtmlLayout({
    title: subject,
    badgeText,
    badgeBg,
    contentHtml,
    orderId,
    appUrl,
  });

  const text = `O2D Notification: Order ${orderId}
Customer: ${customerName}
Current Stage: ${newStatus || 'Processing'}
Previous Stage: ${previousStatus || 'N/A'}
Total Amount: ${formattedAmount}
Action Required: ${actionRequired}
Updated By: ${user || 'System'}
Link: ${appUrl}/orders?orderId=${encodeURIComponent(orderId || '')}`;

  return { subject, html, text };
}
