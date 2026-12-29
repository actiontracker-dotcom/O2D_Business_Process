export class FulfillmentError extends Error {
  constructor(message, status = 409) { super(message); this.name = 'FulfillmentError'; this.status = status; }
}
export const requireCondition = (ok, message, status) => { if (!ok) throw new FulfillmentError(message, status); };
export const inactive = s => /^(cancelled|canceled|reversed|rejected|invalid)$/i.test(String(s || '').trim());
export const verified = s => /^(verified|cleared|paid|fully paid)$/i.test(String(s || '').trim());
export const quantity = value => {
  const n = Number(String(value ?? '').replace(/[,₹\s]/g, ''));
  requireCondition(Number.isFinite(n) && n >= 0 && n <= 1e12, 'Invalid non-negative quantity or amount');
  return n;
};
export const round = n => Math.round((n + Number.EPSILON) * 1e6) / 1e6;
export const money = n => Math.round((n + Number.EPSILON) * 100) / 100;
export const sum = (rows, field) => round(rows.reduce((n, r) => n + quantity(r[field]), 0));
export const key = v => String(v || '').trim();
const byId = (rows, field, issues) => {
  const map = new Map();
  for (const row of rows || []) {
    const id = key(row[field]);
    if (!id || map.has(id)) issues.push(`${field}: missing or duplicate ID ${id}`);
    else map.set(id, row);
  }
  return map;
};

// Read-only compatibility: link legacy invoice lines only when exactly one original
// order line matches. Never guess a duplicate part's identity, or invent a receipt.
export function fulfillmentView(db, orderId) {
  const issues = [], warnings = [];
  const orders = (db.Orders || []).filter(r => r['Order ID'] === orderId);
  requireCondition(orders.length === 1, 'Unique order required', 404);
  const order = orders[0];
  const lines = (db.Order_Items || []).filter(r => r['Order ID'] === orderId);
  const orderMap = byId(lines, 'Order Item ID', issues);
  const invoices = (db.Invoices || []).filter(r => r['Order ID'] === orderId);
  const invoiceMap = byId(invoices, 'Invoice ID', issues);
  const dispatches = (db.Dispatch || []).filter(r => r['Order ID'] === orderId);
  const dispatchMap = byId(dispatches, 'Dispatch ID', issues);
  const deliveries = (db.Delivery || []).filter(r => r['Order ID'] === orderId);
  const deliveryMap = byId(deliveries, 'Delivery ID', issues);
  const invoiceItems = (db.Invoice_Items || []).filter(r => invoiceMap.has(r['Invoice ID'])).map(r => ({ ...r }));
  for (const r of invoiceItems) {
    if (!r['Order Item ID']) {
      const matches = lines.filter(l => key(l['Part No']).toLowerCase() === key(r['Part No']).toLowerCase() && key(l.UOM) === key(r.UOM));
      if (matches.length === 1) { r['Order Item ID'] = matches[0]['Order Item ID']; warnings.push(`Legacy invoice item ${r['Invoice Item ID']} linked by unique part/UOM`); }
      else issues.push(`Invoice item ${r['Invoice Item ID']}: ambiguous legacy order line`);
    }
  }
  const iiMap = byId(invoiceItems, 'Invoice Item ID', issues);
  const dispatchItems = (db.Dispatch_Items || []).filter(r => r['Order ID'] === orderId || dispatchMap.has(r['Dispatch ID']));
  const diMap = byId(dispatchItems, 'Dispatch Item ID', issues);
  const deliveryItems = (db.Delivery_Items || []).filter(r => r['Order ID'] === orderId || deliveryMap.has(r['Delivery ID']));
  byId(deliveryItems, 'Delivery Item ID', issues);
  for (const d of dispatches) {
    if (!inactive(d['Dispatch Status']) && /completed|dispatched|delivered/i.test(d['Dispatch Status']) && !dispatchItems.some(i => i['Dispatch ID'] === d['Dispatch ID']))
      issues.push(`Dispatch ${d['Dispatch ID']}: legacy Items Detail requires reviewed backfill`);
  }
  for (const d of deliveries) {
    if (!inactive(d['Delivery Status']) && (verified(d['Delivery Status']) || /delivered|completed/i.test(d['Delivery Status'])) && !deliveryItems.some(i => i['Delivery ID'] === d['Delivery ID']))
      issues.push(`Delivery ${d['Delivery ID']}: verified item quantities require reconciliation`);
  }
  const totals = new Map(lines.map(l => [l['Order Item ID'], { invoicedQty: 0, dispatchedQty: 0, deliveredQty: 0 }]));
  const invoiceDispatch = new Map(), dispatchDelivery = new Map(), pendingReceipts = new Map();
  const attempt = fn => { try { fn(); } catch (e) { issues.push(e.message); } };
  for (const r of invoiceItems) attempt(() => {
    const l = orderMap.get(r['Order Item ID']);
    requireCondition(l && key(l['Part No']) === key(r['Part No']) && key(l.UOM) === key(r.UOM), `Invoice item ${r['Invoice Item ID']}: invalid order link or UOM`);
    if (!inactive(invoiceMap.get(r['Invoice ID'])['Invoice Status'])) totals.get(r['Order Item ID']).invoicedQty += quantity(r.Quantity);
  });
  for (const r of dispatchItems) attempt(() => {
    const parent = dispatchMap.get(r['Dispatch ID']), ii = iiMap.get(r['Invoice Item ID']);
    requireCondition(parent && ii && r['Order ID'] === orderId && parent['Invoice ID'] === ii['Invoice ID'] && r['Invoice ID'] === ii['Invoice ID'] && r['Order Item ID'] === ii['Order Item ID'] && key(r.UOM) === key(ii.UOM), `Dispatch item ${r['Dispatch Item ID']}: invalid links`);
    if (inactive(r.Status) || inactive(parent['Dispatch Status'])) return;
    requireCondition(!inactive(invoiceMap.get(r['Invoice ID'])['Invoice Status']), 'Active dispatch against cancelled invoice');
    const q = quantity(r['Dispatched Qty']);
    totals.get(r['Order Item ID']).dispatchedQty += q;
    invoiceDispatch.set(r['Invoice Item ID'], round((invoiceDispatch.get(r['Invoice Item ID']) || 0) + q));
  });
  for (const r of deliveryItems) attempt(() => {
    const parent = deliveryMap.get(r['Delivery ID']), di = diMap.get(r['Dispatch Item ID']);
    requireCondition(parent && di && r['Order ID'] === orderId && parent['Dispatch ID'] === di['Dispatch ID'] && r['Dispatch ID'] === di['Dispatch ID'] && r['Invoice ID'] === di['Invoice ID'] && r['Invoice Item ID'] === di['Invoice Item ID'] && r['Order Item ID'] === di['Order Item ID'] && key(r.UOM) === key(di.UOM), `Delivery item ${r['Delivery Item ID']}: invalid links`);
    if (inactive(r['Delivery Status']) || inactive(parent['Delivery Status'])) return;
    requireCondition(!inactive(di.Status) && !inactive(dispatchMap.get(di['Dispatch ID'])['Dispatch Status']), 'Receipt against reversed dispatch');
    const q = quantity(r['Delivered Qty']), id = r['Dispatch Item ID'];
    pendingReceipts.set(id, round((pendingReceipts.get(id) || 0) + q));
    if (verified(r['Delivery Status']) && verified(parent['Delivery Status']) && r['Verified By'] && r['Verification Date'] && parent['Verified By'] && parent['Verification Date']) {
      totals.get(r['Order Item ID']).deliveredQty += q;
      dispatchDelivery.set(id, round((dispatchDelivery.get(id) || 0) + q));
    }
  });
  for (const r of invoiceItems) attempt(() => requireCondition((invoiceDispatch.get(r['Invoice Item ID']) || 0) <= quantity(r.Quantity), 'Over-dispatched invoice item ' + r['Invoice Item ID']));
  for (const r of dispatchItems) attempt(() => requireCondition((pendingReceipts.get(r['Dispatch Item ID']) || 0) <= quantity(r['Dispatched Qty']), 'Over-received dispatch item ' + r['Dispatch Item ID']));
  const items = lines.map(l => {
    const t = totals.get(l['Order Item ID']);
    const item = { ...l, orderItemId: l['Order Item ID'], partNo: l['Part No'], description: l.Description, uom: l.UOM, ...t };
    attempt(() => {
      const ordered = quantity(l['Ordered Qty']), reserved = quantity(l['Reserved Qty']);
      for (const k of Object.keys(t)) item[k] = round(t[k]);
      requireCondition(item.deliveredQty <= item.dispatchedQty && item.dispatchedQty <= item.invoicedQty && item.invoicedQty <= ordered, `Quantity chain invalid for ${item.orderItemId}`);
      // Historical cumulative data is evidence of missing transactions, never silently zero it.
      for (const [field, value] of [['Invoiced Qty', item.invoicedQty], ['Dispatched Qty', item.dispatchedQty], ['Delivered Qty', item.deliveredQty]]) {
        if (!order['Fulfillment Mode'] && quantity(l[field]) !== value) issues.push(`${item.orderItemId}: ${field} differs from transactions`);
      }
      Object.assign(item, { orderedQty: ordered, reservedQty: reserved, pendingInvoiceQty: round(ordered - item.invoicedQty), pendingDispatchQty: round(ordered - item.dispatchedQty), pendingDeliveryQty: round(ordered - item.deliveredQty), inTransitQty: round(item.dispatchedQty - item.deliveredQty), shortQty: round(Math.max(0, ordered - item.dispatchedQty - reserved)), eligibleInvoiceQty: round(Math.max(0, Math.min(ordered - item.invoicedQty, reserved - (item.invoicedQty - item.dispatchedQty)))) });
      item.status = item.deliveredQty === ordered ? 'Delivered' : item.deliveredQty > 0 ? 'Partially Delivered' : item.dispatchedQty > 0 ? 'In Transit' : item.invoicedQty > 0 ? 'Invoiced' : item.shortQty > 0 ? 'Material Required' : 'Available';
    });
    return item;
  });
  const validInvoices = invoices.filter(i => !inactive(i['Invoice Status']));
  const payments = (db.Payments || []).filter(p => p['Order ID'] === orderId || invoiceMap.has(p['Invoice ID']));
  byId(payments, 'Payment ID', issues);
  // A duplicate in another order cannot make this order ambiguous. A collision
  // involving any linked row still blocks mutations until it is reconciled.
  for (const [sheet, field, linkedRows] of [['Orders', 'Order ID', orders], ['Order_Items', 'Order Item ID', lines], ['Invoices', 'Invoice ID', invoices], ['Invoice_Items', 'Invoice Item ID', invoiceItems], ['Dispatch', 'Dispatch ID', dispatches], ['Dispatch_Items', 'Dispatch Item ID', dispatchItems], ['Delivery', 'Delivery ID', deliveries], ['Delivery_Items', 'Delivery Item ID', deliveryItems], ['Payments', 'Payment ID', payments]]) {
    const linkedIds = new Set(linkedRows.map(r => key(r[field])).filter(Boolean));
    if (!linkedIds.size) continue;
    const counts = new Map();
    for (const row of db[sheet] || []) {
      const id = key(row[field]);
      if (linkedIds.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
    }
    const dupes = [...counts.entries()].filter(([_, count]) => count > 1);
    if (dupes.length > 0) {
      const details = dupes.map(([id, c]) => `${id} (${c} rows)`).join(', ');
      issues.push(`${sheet}: duplicate transaction identifiers require reconciliation [${details}]`);
    }
  }
  for (const inv of validInvoices) {
    const paid = sum(payments.filter(p => p['Invoice ID'] === inv['Invoice ID'] && verified(p['Payment Status'])), 'Payment Amount');
    if (paid > quantity(inv['Total Invoice Amount'])) issues.push(`Invoice ${inv['Invoice ID']}: overpayment allocation`);
  }
  const financial = { originalAmount: quantity(order['Total Order Amount']), invoicedAmount: sum(validInvoices, 'Total Invoice Amount'), receivedAmount: 0, outstandingAmount: 0, advanceAmount: 0 };
  for (const p of payments) {
    if (!verified(p['Payment Status'])) continue;
    if (!p['Invoice ID']) financial.advanceAmount += quantity(p['Payment Amount']);
    else if (validInvoices.some(i => i['Invoice ID'] === p['Invoice ID']) && p['Order ID'] === orderId) financial.receivedAmount += quantity(p['Payment Amount']);
    else issues.push(`Payment ${p['Payment ID']}: invalid invoice allocation`);
  }
  financial.outstandingAmount = money(financial.invoicedAmount - financial.receivedAmount);
  financial.unbilledAmount = money(financial.originalAmount - financial.invoicedAmount);
  if (financial.outstandingAmount < 0 || financial.unbilledAmount < 0) issues.push('Invalid financial allocation');
  const complete = items.length > 0 && items.every(i => i.pendingDeliveryQty === 0);
  const status = complete ? 'Delivered' : items.some(i => i.deliveredQty > 0) ? 'Partially Delivered' : items.some(i => i.dispatchedQty > 0) ? 'Delivery' : items.some(i => i.invoicedQty > 0) ? 'Dispatch' : order['Order Status'];
  return { order, items, invoices, invoiceItems, dispatches, dispatchItems, deliveries, deliveryItems, payments, financial, status, issues: [...new Set(issues)], warnings, invoiceDispatch: Object.fromEntries(invoiceDispatch), dispatchDelivery: Object.fromEntries(dispatchDelivery), pendingReceipts: Object.fromEntries(pendingReceipts), materialRequests: (db.Material_Requests || []).filter(r => r['Order ID'] === orderId) };
}

export function summaryOperations(view, now, actor) {
  requireCondition(!view.issues.length, view.issues.join('; '));
  return [...view.items.map(i => ({ sheet: 'Order_Items', index: i._index, values: {
    'Invoiced Qty': i.invoicedQty, 'Dispatched Qty': i.dispatchedQty, 'Delivered Qty': i.deliveredQty,
    'Pending Invoice Qty': i.pendingInvoiceQty, 'Pending Dispatch Qty': i.pendingDispatchQty,
    'Pending Delivery Qty': i.pendingDeliveryQty, 'In Transit Qty': i.inTransitQty,
    'Short Qty': i.shortQty, 'Item Fulfillment Status': i.status,
  } })), { sheet: 'Orders', index: view.order._index, values: { 'Order Status': view.status, 'Current Stage': view.status, 'Fulfillment Status': view.status, 'Last Fulfillment Update': now, 'Updated By': actor, 'Updated Date': now } }];
}
