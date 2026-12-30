import { randomUUID, createHash } from 'node:crypto';
import { hasModuleAccess } from '../permissions.js';
import { fulfillmentView, summaryOperations, requireCondition as check, quantity as n, round, money, sum, inactive, verified } from './model.mjs';

export const actionModules = { request: 'order', approve: 'accounts', hold: 'accounts', reject: 'accounts', resume: 'accounts', releaseReservation: 'order', invoice: 'invoice', payment: 'payment', verifyPayment: 'accounts', cancelPayment: 'accounts', dispatch: 'dispatch', reverseDispatch: 'dispatch', receipt: 'delivery', verifyReceipt: 'delivery', cancelReceipt: 'delivery', cancelInvoice: 'invoice', cancelOrder: 'order' };
const stable = value => JSON.stringify(value, (k, v) => v && !Array.isArray(v) && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
const fingerprint = value => createHash('sha256').update(stable(value)).digest('hex');
const active = (rows, field) => rows.filter(r => !inactive(r[field]));
const select = (rows, selections, idField, available) => {
  check(Array.isArray(selections) && selections.length > 0, 'Select at least one item');
  check(new Set(selections.map(s => s.id)).size === selections.length, 'Duplicate selected item');
  return selections.map(s => {
    const row = rows.find(r => r[idField] === s.id), qty = n(s.qty);
    check(row && qty > 0 && qty <= available(row), 'Invalid or unavailable selected quantity: ' + s.id);
    return { row, qty };
  });
};
export function applyOperations(db, ops) {
  const result = structuredClone(db);
  for (const op of ops) {
    result[op.sheet] ||= [];
    if (op.index == null) result[op.sheet].push({ ...op.values, _index: Math.max(0, ...result[op.sheet].map(r => r._index || 0)) + 1 });
    else {
      const row = result[op.sheet].find(r => r._index === op.index);
      check(row, 'Missing row during transaction');
      Object.assign(row, op.values);
    }
  }
  return result;
}

export function planFulfillment(db, body, user, { now = new Date().toISOString(), inventorySheet = 'Inventory' } = {}) {
  const { action, orderId, operationId } = body;
  const requiredModule = actionModules[action];
  check(requiredModule && (hasModuleAccess(user, requiredModule) || (action === 'payment' && hasModuleAccess(user, 'accounts'))), 'Access denied', 403);
  const actor = user.sub || user.username;
  check(actor && typeof operationId === 'string' && /^[a-zA-Z0-9_-]{12,100}$/.test(operationId), 'A stable Operation ID is required', 400);
  const hash = fingerprint(body);
  const auditId = 'FO-' + operationId;
  const previous = (db.Activity_Log || []).find(r => r['Activity ID'] === auditId);
  if (previous) {
    const result = JSON.parse(previous.Remark || '{}');
    check(result.hash === hash && previous['Performed By'] === actor, 'Operation ID already used for another request');
    return { ops: [], result: { ...result.result, replayed: true } };
  }
  const view = fulfillmentView(db, orderId), order = view.order;
  check(!view.issues.length, 'Reconciliation required: ' + view.issues.join('; '));
  check(!['Cancelled', 'Closed'].includes(order['Order Status']), 'Order is closed');
  const ops = [], result = { success: true, orderId, operationId };
  const put = (sheet, row, values) => ops.push({ sheet, index: row?._index, values });
  const common = { 'Order ID': orderId, 'Operation ID': operationId };
  const created = { 'Created By': actor, 'Created Date': now, 'Updated Date': now, 'Operation ID': operationId };
  let scope = JSON.parse(order['Accounts Approval Scope'] || 'null');
  const invoice = () => {
    const i = view.invoices.find(i => i['Invoice ID'] === body.invoiceId);
    check(i && !inactive(i['Invoice Status']), 'Active invoice required');
    return i;
  };
  const invoicePayments = id => view.payments.filter(p => p['Invoice ID'] === id);
  const scopePayments = () => view.payments.filter(p => {
    if (p['Invoice ID']) return false;
    try { return JSON.parse(p.Remark || '{}').scopeId === scope?.id; } catch { return false; }
  });
  const snapshot = () => fingerprint([order['Total Order Amount'], order['Customer ID'], order['Payment Terms'], order['Terms Of Delivery'], view.items.map(i => [i.orderItemId, i.orderedQty, i.invoicedQty, i['Basic Amount'], i['GST Amount'], i['Total Amount']])]);
  const scopedLines = () => {
    check(scope?.items?.length && scope.snapshot === snapshot(), 'Approval scope is stale; request Accounts review again');
    return select(view.items, scope.items, 'orderItemId', i => i.eligibleInvoiceQty);
  };
  const scopeAmounts = selected => {
    // Cumulative rounding allocates each original line's net price, discount and GST
    // exactly once. The final invoice receives the remainder, including extra charges.
    const rows = selected.map(({ row, qty }) => {
      const values = {};
      for (const field of ['Basic Amount', 'GST Amount', 'Total Amount'])
        values[field] = money(money(n(row[field]) * (row.invoicedQty + qty) / row.orderedQty) - money(n(row[field]) * row.invoicedQty / row.orderedQty));
      return { row, qty, values };
    });
    const lineTotal = sum(view.items, 'Total Amount');
    check(lineTotal > 0 && money(lineTotal) <= money(view.financial.originalAmount), 'Reconcile original line amounts and order charges');
    const extra = money(view.financial.originalAmount - lineTotal);
    const already = sum(active(view.invoices, 'Invoice Status'), 'Other Amount');
    const progress = view.items.reduce((total, i) => total + n(i['Total Amount']) * i.invoicedQty / i.orderedQty, 0) + rows.reduce((t, i) => t + n(i.row['Total Amount']) * i.qty / i.row.orderedQty, 0);
    const other = money(money(extra * progress / lineTotal) - already);
    return { rows, basic: money(rows.reduce((t, i) => t + i.values['Basic Amount'], 0)), gst: money(rows.reduce((t, i) => t + i.values['GST Amount'], 0)), other, total: money(rows.reduce((t, i) => t + i.values['Total Amount'], 0) + other) };
  };
  const clearance = inv => {
    check(inv['Accounts Approval Status'] === 'Approved', 'Invoice Accounts approval required');
    const approval = JSON.parse(inv.Remark || '{}').approval;
    check(approval, 'Missing invoice approval terms');
    const payments = invoicePayments(inv['Invoice ID']);
    const paid = sum(payments.filter(p => verified(p['Payment Status'])), 'Payment Amount');
    check(!payments.some(p => !inactive(p['Payment Status']) && !verified(p['Payment Status'])), 'Verify pending payments first');
    check(approval.type !== 'Immediate Payment' || paid >= n(inv['Total Invoice Amount']), 'Full verified payment required');
    check(approval.type === 'Immediate Payment' || approval.due >= now.slice(0, 10), 'Credit approval expired; Accounts review required');
  };

  if (action === 'request') {
    check(['Full', 'Partial'].includes(body.mode), 'Choose Full or Partial fulfillment');
    check(!scope || ['Invoiced', 'On Hold', 'Rejected'].includes(scope.status), 'A fulfillment scope is already awaiting processing');
    check(!view.financial.advanceAmount, 'Allocate existing unassigned advances through reconciliation before starting a new scope');
    const selected = select(view.items, body.items, 'orderItemId', i => i.eligibleInvoiceQty);
    if (body.mode === 'Full') check(view.items.every(i => i.pendingInvoiceQty === 0 || selected.some(s => s.row.orderItemId === i.orderItemId && s.qty === i.pendingInvoiceQty)), 'Full fulfillment requires all remaining items');
    if (body.mode === 'Partial') check(body.deliveryTermsConfirmed === true, 'Confirm customer delivery terms permit partial fulfillment');
    const amounts = scopeAmounts(selected);
    scope = { id: 'FS-' + randomUUID(), status: 'Pending Verification', mode: body.mode, items: body.items, snapshot: snapshot(), total: amounts.total, requestedBy: actor, requestedAt: now, deliveryTermsConfirmed: body.deliveryTermsConfirmed === true };
    put('Orders', order, { 'Fulfillment Mode': body.mode, 'Accounts Approval Scope': JSON.stringify(scope) });
  } else if (action === 'resume') {
    check(scope && ['On Hold', 'Approved'].includes(scope.status), 'An uninvoiced scope is required to reopen verification');
    scopedLines();
    scope.status = 'Pending Verification'; delete scope.approvedAt; delete scope.approvedBy;
    put('Orders', order, { 'Accounts Approval Scope': JSON.stringify(scope) });
  } else if (action === 'releaseReservation') {
    check(user.role === 'Admin' && body.reason?.trim(), 'Admin and release reason required', 403);
    check(!scope || ['Invoiced', 'On Hold'].includes(scope.status), 'Resolve pending Accounts scope before releasing reservations');
    const selected = select(view.items, body.items, 'orderItemId', i => Math.max(0, i.reservedQty - (i.invoicedQty - i.dispatchedQty)));
    for (const { row, qty } of selected) put('Order_Items', row, { 'Reserved Qty': round(row.reservedQty - qty), 'Manual Reserved Qty': Math.max(0, n(row['Manual Reserved Qty']) - qty) });
  } else if (action === 'approve' || action === 'hold' || action === 'reject') {
    check(scope?.status === 'Pending Verification', 'Pending Accounts scope required');
    if (action === 'hold' || action === 'reject') { check(body.reason?.trim(), 'Accounts reason required'); scope.status = action === 'hold' ? 'On Hold' : 'Rejected'; scope.reason = body.reason; }
    else {
      const amounts = scopeAmounts(scopedLines());
      check(amounts.total === scope.total, 'Scope amount changed');
      check(['Immediate Payment', 'Credit Payment', 'Partial Payment'].includes(body.type), 'Choose payment policy');
      const activeScopePayments = scopePayments();
      check(!activeScopePayments.some(p => !inactive(p['Payment Status']) && !verified(p['Payment Status'])), 'Verify pending scope payments first');
      let paid = sum(activeScopePayments.filter(p => verified(p['Payment Status'])), 'Payment Amount');
      const inlineRef = String(body.reference || '').trim();
      const hasInlinePayment = ['Immediate Payment', 'Partial Payment'].includes(body.type) && body.amount != null && body.amount !== '' && Number(body.amount) > 0 && inlineRef;
      if (hasInlinePayment) {
        const amount = n(body.amount);
        const mode = body.mode || 'Bank Transfer';
        const date = body.date || now.slice(0, 10);
        check(amount > 0 && money(amount) === amount && ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Other'].includes(mode), 'Valid amount, reference and payment mode required');
        check(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date) && date <= now.slice(0, 10), 'Valid payment date required');
        const existing = (db.Payments || []).find(p => String(p['Transaction Reference']).trim().toLowerCase() === inlineRef.toLowerCase());
        if (existing) {
          const sameScope = activeScopePayments.some(p => p['Payment ID'] === existing['Payment ID']);
          check(sameScope && verified(existing['Payment Status']) && money(n(existing['Payment Amount'])) === amount && existing['Payment Mode'] === mode && existing['Payment Date'] === date, 'Payment reference already allocated');
        } else {
          check(money(sum(active(activeScopePayments, 'Payment Status'), 'Payment Amount') + amount) <= scope.total, 'Payment exceeds invoice balance');
          const paymentId = 'FP-' + randomUUID();
          put('Payments', null, { ...common, 'Payment ID': paymentId, 'Invoice ID': '', 'Customer ID': order['Customer ID'], 'Invoice Amount': scope.total, 'Payment Amount': amount, 'Payment Date': date, 'Payment Mode': mode, 'Transaction Reference': inlineRef, 'Payment Status': 'Verified', 'Verified By': actor, 'Verification Date': now, Bank: body.bank || '', Remark: JSON.stringify({ scopeId: scope.id, reason: body.reason || '' }) });
          paid = money(paid + amount);
          result.paymentId = paymentId;
        }
      }
      check((body.type !== 'Immediate Payment' || paid === scope.total) && (body.type !== 'Partial Payment' || (paid > 0 && paid < scope.total)) && paid <= scope.total, 'Verified payment does not match selected terms');
      const creditAmount = money(scope.total - paid);
      if (creditAmount > 0) {
        check(/^\d{4}-\d{2}-\d{2}$/.test(body.due || '') && Number.isFinite(Date.parse(body.due)) && new Date(body.due).toISOString().startsWith(body.due) && body.due >= now.slice(0, 10), 'Valid credit due date required');
      }
      Object.assign(scope, { status: 'Approved', type: body.type, creditAmount, due: body.due || '', remarks: body.reason || '', approvedBy: actor, approvedAt: now });
    }
    put('Orders', order, { 'Accounts Approval Scope': JSON.stringify(scope) });
  } else if (action === 'invoice') {
    check(scope?.status === 'Approved', 'A fresh Accounts approval is required for this batch');
    const amounts = scopeAmounts(scopedLines());
    check(amounts.total === scope.total, 'Approved value changed');
    // Retain the existing official Accounts invoice number format; sequence is separate.
    const id = 'FI-' + randomUUID(), number = 'INV-' + id.slice(3, 15).toUpperCase();
    check(!(db.Invoices || []).some(i => i['Invoice Number'] === number), 'Invoice number collision; retry');
    put('Invoices', null, { ...common, 'Invoice ID': id, 'Invoice Number': number, 'Invoice Sequence': view.invoices.length + 1, 'Fulfillment Mode': scope.mode, 'Customer ID': order['Customer ID'], 'Invoice Date': now.slice(0, 10), 'Payment Terms': order['Payment Terms'], 'Basic Amount': amounts.basic, 'GST Amount': amounts.gst, 'Other Amount': amounts.other, 'Discount': 0, 'Total Invoice Amount': amounts.total, 'Invoice Status': 'Generated', 'Accounts Approval Status': 'Approved', 'Accounts Approved By': scope.approvedBy, 'Accounts Approved Date': scope.approvedAt, 'Created By': actor, 'Created Date': now, Remark: JSON.stringify({ approval: scope }) });
    for (const { row, qty, values } of amounts.rows) put('Invoice_Items', null, { 'Invoice Item ID': 'FL-' + randomUUID(), 'Invoice ID': id, 'Order Item ID': row.orderItemId, 'Operation ID': operationId, ...Object.fromEntries(['Part No', 'Description', 'HSN Code', 'UOM', 'Unit Price', 'GST Rate'].map(k => [k, row[k]])), Discount: money(n(row.Discount) * qty / row.orderedQty), Quantity: qty, ...values, Source: 'Order' });
    const advances = scopePayments();
    check(!advances.some(p => !inactive(p['Payment Status']) && !verified(p['Payment Status'])), 'Verify pending advance first');
    for (const p of advances.filter(p => verified(p['Payment Status']))) put('Payments', p, { 'Invoice ID': id, 'Invoice Amount': amounts.total });
    scope.status = 'Invoiced'; scope.invoiceId = id;
    put('Orders', order, { 'Accounts Approval Scope': JSON.stringify(scope) });
    result.invoiceId = id;
  } else if (action === 'payment') {
    const inv = body.invoiceId ? invoice() : null, amount = n(body.amount);
    if (!inv) check(scope && ['Pending Verification', 'Approved'].includes(scope.status), 'Pending approval scope required for advance payment');
    const targetTotal = inv ? n(inv['Total Invoice Amount']) : scope.total;
    const allocated = inv ? invoicePayments(body.invoiceId) : scopePayments();
    check(amount > 0 && money(amount) === amount && body.reference?.trim() && ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Other'].includes(body.mode), 'Valid amount, reference and payment mode required');
    check(/^\d{4}-\d{2}-\d{2}$/.test(body.date || '') && Number.isFinite(Date.parse(body.date)) && new Date(body.date).toISOString().startsWith(body.date) && body.date <= now.slice(0, 10), 'Valid payment date required');
    check(!db.Payments.some(p => String(p['Transaction Reference']).trim().toLowerCase() === body.reference.trim().toLowerCase()), 'Payment reference already allocated');
    check(money(sum(active(allocated, 'Payment Status'), 'Payment Amount') + amount) <= targetTotal, 'Payment exceeds invoice balance');
    const id = 'FP-' + randomUUID();
    put('Payments', null, { ...common, 'Payment ID': id, 'Invoice ID': body.invoiceId || '', 'Customer ID': order['Customer ID'], 'Invoice Amount': targetTotal, 'Payment Amount': amount, 'Payment Date': body.date, 'Payment Mode': body.mode, 'Transaction Reference': body.reference.trim(), 'Payment Status': 'Pending', Bank: body.bank || '', Remark: inv ? (body.reason || '') : JSON.stringify({ scopeId: scope.id, reason: body.reason || '' }) });
    result.paymentId = id;
  } else if (action === 'verifyPayment' || action === 'cancelPayment') {
    const p = view.payments.find(p => p['Payment ID'] === body.paymentId);
    check(p && !inactive(p['Payment Status']), 'Active payment required');
    if (action === 'verifyPayment') {
      check(p['Payment Status'] === 'Pending', 'Payment already verified');
      put('Payments', p, { 'Payment Status': 'Verified', 'Verified By': actor, 'Verification Date': now, 'Operation ID': operationId });
    } else {
      check(body.reason?.trim(), 'Cancellation reason required');
      check(!view.dispatchItems.some(d => d['Invoice ID'] === p['Invoice ID'] && !inactive(d.Status)), 'Payment reversal after dispatch requires an Accounts adjustment workflow');
      put('Payments', p, { 'Payment Status': 'Cancelled', Remark: body.reason, 'Operation ID': operationId });
    }
  } else if (action === 'dispatch') {
    const inv = invoice(); clearance(inv);
    const selected = select(view.invoiceItems.filter(i => i['Invoice ID'] === body.invoiceId), body.items, 'Invoice Item ID', i => round(n(i.Quantity) - (view.invoiceDispatch[i['Invoice Item ID']] || 0)));
    const id = 'FD-' + randomUUID(), stock = new Map(), deductions = new Map();
    for (const { row, qty } of selected) {
      const l = view.items.find(l => l.orderItemId === row['Order Item ID']);
      deductions.set(l.orderItemId, round((deductions.get(l.orderItemId) || 0) + qty));
      check(deductions.get(l.orderItemId) <= l.reservedQty, 'Reservation no longer available');
      const location = body.items.find(s => s.id === row['Invoice Item ID']).location;
      check(['A RAIPUR', 'B RAIGARH', 'C AMBIKAPUR', 'D SATNA'].includes(location), 'Select a stock location');
      const matches = db[inventorySheet].filter(i => String(i['Parts No'] || i['Part No.'] || i['Part No']).trim().toLowerCase() === String(row['Part No']).trim().toLowerCase());
      check(matches.length === 1, 'Unique inventory row required');
      const s = matches[0], k = s._index + ':' + location;
      const entry = stock.get(k) || { row: s, location, qty: 0 }; entry.qty += qty; stock.set(k, entry);
      check(entry.qty <= n(s[location]), 'Insufficient stock at selected location');
      put('Dispatch_Items', null, { ...common, ...created, 'Dispatch Item ID': 'FDI-' + randomUUID(), 'Dispatch ID': id, 'Invoice ID': body.invoiceId, 'Invoice Item ID': row['Invoice Item ID'], 'Order Item ID': row['Order Item ID'], 'Part No': row['Part No'], Description: row.Description, UOM: row.UOM, 'Dispatched Qty': qty, 'Stock Location': location, Status: 'Completed', Remark: JSON.stringify({ tallyBefore: n(s[location]), tallyExpected: round(n(s[location]) - entry.qty) }) });
    }
    for (const [itemId, qty] of deductions) { const l = view.items.find(l => l.orderItemId === itemId); put('Order_Items', l, { 'Reserved Qty': round(l.reservedQty - qty), 'Manual Reserved Qty': Math.max(0, n(l['Manual Reserved Qty']) - qty) }); }
    const details = selected.map(({ row, qty }) => ({ orderItemId: row['Order Item ID'], invoiceItemId: row['Invoice Item ID'], partNo: row['Part No'], dispatchQty: qty }));
    put('Dispatch', null, { ...common, 'Dispatch ID': id, 'Invoice ID': body.invoiceId, 'Dispatch Number': body.number || id, 'Dispatch Date': now.slice(0, 10), 'Customer ID': order['Customer ID'], Transporter: body.transporter || '', 'Vehicle Number': body.vehicle || '', 'LR Number': body.lr || '', 'Dispatch Address': body.address || '', 'Dispatch Qty': selected.reduce((s, i) => s + i.qty, 0), 'Dispatch Status': 'Completed', 'Prepared By': actor, 'Approved By': actor, 'Items Detail': JSON.stringify(details), Remark: body.reason || '' });
    result.dispatchId = id;
  } else if (action === 'receipt') {
    const d = view.dispatches.find(d => d['Dispatch ID'] === body.dispatchId);
    check(d && !inactive(d['Dispatch Status']), 'Active dispatch required');
    check(body.receivedBy?.trim() && (body.podNumber?.trim() || body.podFile?.trim()), 'Receiver and POD required');
    const selected = select(view.dispatchItems.filter(i => i['Dispatch ID'] === body.dispatchId && !inactive(i.Status)), body.items, 'Dispatch Item ID', i => round(n(i['Dispatched Qty']) - (view.pendingReceipts[i['Dispatch Item ID']] || 0)));
    const id = 'FV-' + randomUUID();
    put('Delivery', null, { ...common, 'Delivery ID': id, 'Dispatch ID': body.dispatchId, 'Customer ID': order['Customer ID'], 'Delivery Date': now.slice(0, 10), 'Received By': body.receivedBy, 'Receiver Contact': body.contact || '', 'POD Number': body.podNumber || '', 'POD File': body.podFile || '', 'Delivery Status': 'Pending Verification', 'Delivery Remark': body.reason || '' });
    for (const { row, qty } of selected) put('Delivery_Items', null, { ...common, ...created, 'Delivery Item ID': 'FVI-' + randomUUID(), 'Delivery ID': id, ...Object.fromEntries(['Dispatch ID', 'Dispatch Item ID', 'Invoice ID', 'Invoice Item ID', 'Order Item ID', 'Part No', 'Description', 'UOM'].map(k => [k, row[k]])), 'Delivered Qty': qty, 'Delivery Status': 'Pending Verification' });
    result.deliveryId = id;
  } else if (action === 'verifyReceipt' || action === 'cancelReceipt') {
    const d = view.deliveries.find(d => d['Delivery ID'] === body.deliveryId);
    check(d?.['Delivery Status'] === 'Pending Verification', 'Pending delivery verification required');
    if (action === 'cancelReceipt') check(body.reason?.trim(), 'Cancellation reason required');
    const fields = { 'Delivery Status': action === 'verifyReceipt' ? 'Verified' : 'Cancelled', 'Verified By': actor, 'Verification Date': now, 'Operation ID': operationId };
    put('Delivery', d, fields);
    for (const i of view.deliveryItems.filter(i => i['Delivery ID'] === body.deliveryId)) put('Delivery_Items', i, { ...fields, 'Updated Date': now });
  } else if (action === 'cancelInvoice') {
    const inv = invoice();
    check(body.reason?.trim(), 'Cancellation reason required');
    check(!view.dispatchItems.some(d => d['Invoice ID'] === body.invoiceId && !inactive(d.Status)), 'Reverse dispatch before invoice cancellation');
    check(!active(invoicePayments(body.invoiceId), 'Payment Status').length, 'Reverse payments before invoice cancellation');
    put('Invoices', inv, { 'Invoice Status': 'Cancelled', 'Operation ID': operationId });
    put('Orders', order, { 'Accounts Approval Scope': '' });
    for (const l of view.items) put('Order_Items', l, { 'Reserved Qty': round(Math.max(0, l.invoicedQty - sum(view.invoiceItems.filter(i => i['Invoice ID'] === body.invoiceId && i['Order Item ID'] === l.orderItemId), 'Quantity') - l.dispatchedQty)), 'Manual Reserved Qty': 0 });
  } else if (action === 'reverseDispatch') {
    check(user.role === 'Admin' && body.reason?.trim(), 'Admin and reversal reason required', 403);
    const d = view.dispatches.find(d => d['Dispatch ID'] === body.dispatchId);
    check(d && !inactive(d['Dispatch Status']), 'Active dispatch required');
    check(!view.deliveryItems.some(i => i['Dispatch ID'] === body.dispatchId && !inactive(i['Delivery Status'])), 'Cancel pending receipts first; verified receipts require a return workflow');
    const restores = new Map();
    for (const i of view.dispatchItems.filter(i => i['Dispatch ID'] === body.dispatchId && !inactive(i.Status))) {
      const matches = db[inventorySheet].filter(r => String(r['Parts No'] || r['Part No.'] || r['Part No']).trim().toLowerCase() === String(i['Part No']).trim().toLowerCase());
      check(matches.length === 1, 'Unique inventory row required');
      const row = matches[0], location = i['Stock Location'], k = row._index + ':' + location;
      check(['A RAIPUR', 'B RAIGARH', 'C AMBIKAPUR', 'D SATNA'].includes(location), 'Invalid original stock location');
      const entry = restores.get(k) || { row, location, qty: 0 }; entry.qty += n(i['Dispatched Qty']); restores.set(k, entry);
      put('Dispatch_Items', i, { Status: 'Reversed', 'Operation ID': operationId, Remark: body.reason, 'Updated Date': now });
    }
    for (const l of view.items) { const qty = sum(view.dispatchItems.filter(i => i['Dispatch ID'] === body.dispatchId && i['Order Item ID'] === l.orderItemId && !inactive(i.Status)), 'Dispatched Qty'); if (qty) put('Order_Items', l, { 'Reserved Qty': round(l.reservedQty + qty) }); }
    put('Dispatch', d, { 'Dispatch Status': 'Reversed', 'Operation ID': operationId, Remark: body.reason });
  } else if (action === 'cancelOrder') {
    check(body.reason?.trim() && !active(view.invoices, 'Invoice Status').length && !active(view.payments, 'Payment Status').length, 'Cancel invoices and payments before cancelling the order');
    for (const l of view.items) put('Order_Items', l, { 'Reserved Qty': 0, 'Manual Reserved Qty': 0 });
    put('Orders', order, { 'Order Status': 'Cancelled', 'Current Stage': 'Cancelled', 'Accounts Approval Scope': '', 'Fulfillment Status': 'Cancelled' });
  }
  let after = applyOperations(db, ops);
  const next = fulfillmentView(after, orderId);
  if (action === 'cancelOrder') next.status = 'Cancelled';
  else if (!next.items.some(i => i.invoicedQty > 0)) next.status = scope?.mode === 'Partial' && next.items.some(i => i.shortQty > 0)
    ? (order['Order Status'] === 'Order to Company' ? 'Order to Company' : 'Material Required')
    : scope?.status === 'Approved' ? 'Invoice' : scope?.status === 'Pending Verification' ? 'Accounts' : next.items.some(i => i.shortQty > 0) ? 'Material Required' : 'Available';
  ops.push(...summaryOperations(next, now, actor));
  put('Activity_Log', null, { 'Activity ID': auditId, 'Entity Type': 'Fulfillment', 'Entity ID': result.invoiceId || result.dispatchId || result.deliveryId || result.paymentId || orderId, 'Order ID': orderId, Action: action, 'Old Status': order['Order Status'], 'New Status': next.status, 'Performed By': actor, Department: requiredModule, Timestamp: now, Remark: JSON.stringify({ hash, result, reason: body.reason || '' }) });
  return { ops, result };
}
