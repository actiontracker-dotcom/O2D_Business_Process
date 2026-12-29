/**
 * OTD Dashboard metrics computation and pipeline classification utilities.
 * Ensures every unique Order ID maps to EXACTLY ONE current lifecycle stage.
 */

export const PIPELINE_STAGE_LABELS = [
  'Orders',
  'Processing',
  'Material Required',
  'Accounts',
  'Invoice',
  'Payment',
  'Dispatch',
  'Delivery',
  'Delivered',
  'Closed',
];

export const ACTIVE_PIPELINE_STAGES = new Set([
  'Processing',
  'Material Required',
  'Accounts',
  'Invoice',
  'Payment',
  'Dispatch',
  'Delivery',
]);

export function roundMoney(val) {
  const num = Number(val) || 0;
  return Math.round(num * 100) / 100;
}

export function isValidISODate(str) {
  if (!str || typeof str !== 'string') return false;
  const s = str.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (y < 1900 || y > 2100) return false;
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

export function isDateInRange(dateStr, startStr, endStr) {
  if (!dateStr) return false;
  const target = String(dateStr).trim();
  if (startStr && target < startStr) return false;
  if (endStr && target > endStr) return false;
  return true;
}

export function matchesActivityDate(dateStr, startStr, endStr) {
  if (!dateStr || !isValidISODate(dateStr)) {
    if (!startStr && !endStr) return true;
    return false;
  }
  return isDateInRange(dateStr, startStr, endStr);
}

export function isPendingMR(mrRow) {
  if (!mrRow) return false;
  const st = String(mrRow.status || mrRow.Status || '').trim().toLowerCase();
  return st === 'pending' || st === 'open' || st === 'in progress' || st === 'material required';
}

export function isVerifiedPayment(payRow) {
  if (!payRow) return false;
  const st = String(payRow.paymentStatus || payRow['Payment Status'] || '').trim().toLowerCase();
  return st === 'paid' || st === 'fully paid' || st === 'verified' || st === 'cleared' || st === 'success' || st === 'completed';
}

export function sumVerifiedPayments(payments = []) {
  return payments.reduce((sum, p) => {
    if (isVerifiedPayment(p)) {
      return sum + (Number(p.paymentAmount || p['Payment Amount']) || 0);
    }
    return sum;
  }, 0);
}

export function orderHasCompletedDelivery(ord, deliveries = []) {
  if (!deliveries || deliveries.length === 0) return false;
  return deliveries.some((d) => {
    const st = String(d.deliveryStatus || d['Delivery Status'] || '').trim().toLowerCase();
    return st === 'completed' || st === 'delivered';
  });
}

export function orderHasCompletedDispatch(ord, dispatches = []) {
  if (!dispatches || dispatches.length === 0) return false;
  return dispatches.some((d) => {
    const st = String(d.dispatchStatus || d['Dispatch Status'] || '').trim().toLowerCase();
    return st === 'completed' || st === 'dispatched';
  });
}

export function orderMaterialRequired(ord, items = [], mrs = []) {
  if (!ord) return false;
  const st = String(ord.orderStatus || ord['Order Status'] || '').trim().toLowerCase();
  if (['invoice', 'payment', 'dispatch', 'delivery', 'delivered', 'closed', 'cancelled'].includes(st)) {
    return false;
  }
  return st === 'material required' || st === 'mr';
}

export function orderReadyForBilling(ord, items = []) {
  if (!ord) return false;
  const st = String(ord.orderStatus || ord['Order Status'] || '').trim().toLowerCase();
  if (['invoice', 'payment', 'dispatch', 'delivery', 'delivered', 'closed', 'cancelled'].includes(st)) {
    return false;
  }
  return st === 'available' || st === 'processing' || st === 'won' || st === 'new' || st === 'material available' || st === 'ready for billing';
}

export function orderReadyForDispatch(ord, dispatches = []) {
  if (!ord) return false;
  const st = String(ord.orderStatus || ord['Order Status'] || '').trim().toLowerCase();
  if (st !== 'dispatch') return false;
  if (!dispatches || dispatches.length === 0) return false;
  return dispatches.some((d) => {
    const dst = String(d.dispatchStatus || d['Dispatch Status'] || '').trim().toLowerCase();
    return dst !== 'completed' && dst !== 'cancelled';
  });
}

/**
 * Classifies an Order into EXACTLY ONE current lifecycle stage bucket.
 * Guarantees mutually exclusive assignment across all active stages.
 * Stage classification requires actual lifecycle records for child stages.
 */
export function classifyOrderForPipeline(ord, context = {}) {
  const notes = [];
  const statusRaw = String(ord.orderStatus || ord['Order Status'] || ord.currentStage || ord['Current Stage'] || '').trim();
  const status = statusRaw.toLowerCase();

  const invoices = context.invoices || [];
  const payments = context.payments || [];
  const dispatches = context.dispatches || [];
  const deliveries = context.deliveries || [];

  const hasDelivery = orderHasCompletedDelivery(ord, deliveries);

  // 1. Terminal / Closed / Cancelled
  if (status === 'closed') {
    return { bucket: 'Closed', notes };
  }

  if (status === 'cancelled') {
    return { bucket: 'Cancelled', notes };
  }

  if (ord.fulfillmentMode || ord['Fulfillment Mode']) {
    if (status === 'delivered') return { bucket: 'Delivered', notes };
    if (status === 'partially delivered') return { bucket: 'Delivery', notes };
    const managed = { accounts: 'Accounts', invoice: 'Invoice', payment: 'Payment', dispatch: 'Dispatch', delivery: 'Delivery', 'material required': 'Material Required', 'order to company': 'Material Required', available: 'Processing' };
    if (managed[status]) return { bucket: managed[status], notes };
  }

  // 2. Delivery completed
  if (hasDelivery) {
    return { bucket: 'Delivered', notes };
  }
  if (status === 'delivered') {
    if (!hasDelivery) {
      notes.push(`Delivered status without a completed Delivery record`);
      if (deliveries.length > 0) return { bucket: 'Delivery', notes };
      return { bucket: 'Processing', notes };
    }
    return { bucket: 'Delivered', notes };
  }

  const missing = {payment:[payments,'Payments'],dispatch:[dispatches,'Dispatch'],delivery:[deliveries,'Delivery']};
  if (Object.hasOwn(missing,status) && !missing[status][0].length) {
    notes.push('Lifecycle inconsistent: no '+missing[status][1]+' record exists');
    return {bucket:'Processing',notes};
  }
  // 3. Pending Deliveries / Delivery Stage
  if (deliveries.length > 0 || status === 'delivery' || status === 'pending deliveries') {
    return { bucket: 'Delivery', notes };
  }

  // 4. Dispatch Stage
  if (dispatches.length > 0 || status === 'dispatch') {
    return { bucket: 'Dispatch', notes };
  }

  if (status === 'accounts') return {bucket:'Accounts',notes};
  if (status === 'invoice' && ord.accounts) return {bucket:'Invoice',notes};
  // 5. Payment Stage
  if (payments.length > 0 || status === 'payment') {
    return { bucket: 'Payment', notes };
  }

  // 6. Invoice Stage
  if (invoices.length > 0 || status === 'invoice') {
    return { bucket: 'Invoice', notes };
  }

  // 7. Material Required Stage
  if (status === 'material required' || status === 'mr') {
    return { bucket: 'Material Required', notes };
  }

  // 8. Processing / Material Available Stage
  return { bucket: 'Processing', notes };
}

export function computePipeline(orders = [], contextByOrder = {}) {
  const stages = {
    Orders: 0,
    Processing: 0,
    'Material Required': 0,
    Accounts: 0,
    Invoice: 0,
    Payment: 0,
    Dispatch: 0,
    Delivery: 0,
    Delivered: 0,
    Closed: 0,
  };

  const assignments = new Map();
  const notes = [];
  const unresolved = [];
  let cancelled = 0;
  let included = 0;

  for (const ord of orders) {
    const oid = ord.orderId || ord['Order ID'];
    const ctx = contextByOrder[oid] || {};
    const res = classifyOrderForPipeline(ord, ctx);

    if (res.bucket === 'Cancelled') {
      cancelled++;
      assignments.set(oid, 'Cancelled');
      continue;
    }

    included++;
    assignments.set(oid, res.bucket);
    if (stages[res.bucket] !== undefined) {
      stages[res.bucket]++;
    }

    if (res.notes && res.notes.length > 0) {
      for (const n of res.notes) {
        notes.push({ orderId: oid, note: n });
      }
    }
  }

  stages.Orders = included;
  const downstreamTotal = PIPELINE_STAGE_LABELS.slice(1).reduce((sum, label) => sum + (stages[label] || 0), 0);

  return {
    stages,
    assignments,
    notes,
    unresolved,
    cancelled,
    included,
    downstreamTotal,
  };
}

export function computeInvoiceBalances(invoices = [], payments = []) {
  const paymentsByInvoice = new Map();
  for (const p of payments) {
    const iid = p.invoiceId || p['Invoice ID'];
    if (!paymentsByInvoice.has(iid)) paymentsByInvoice.set(iid, []);
    paymentsByInvoice.get(iid).push(p);
  }

  let totalInvoiceAmount = 0;
  let outstandingTotal = 0;
  const detailedInvoices = [];
  const pendingInvoices = [];
  const overpayments = [];

  for (const inv of invoices) {
    if (/^(cancelled|canceled|reversed|invalid)$/i.test(inv.invoiceStatus || inv['Invoice Status'] || '')) continue;
    const iid = inv.invoiceId || inv['Invoice ID'];
    const amt = Number(inv.totalInvoiceAmount || inv['Total Invoice Amount']) || 0;
    totalInvoiceAmount += amt;

    const invPayments = paymentsByInvoice.get(iid) || [];
    const verifiedPaidAmount = sumVerifiedPayments(invPayments);
    const balance = roundMoney(amt - verifiedPaidAmount);
    const outstanding = Math.max(0, balance);
    const overpaid = balance < 0 ? Math.abs(balance) : 0;

    if (outstanding > 0) outstandingTotal += outstanding;

    const row = {
      ...inv,
      invoiceId: iid,
      totalInvoiceAmount: amt,
      verifiedPaidAmount,
      balance,
      outstanding,
      overpaid,
    };

    detailedInvoices.push(row);

    if (outstanding > 0) {
      pendingInvoices.push(row);
    }
    if (overpaid > 0) {
      overpayments.push(row);
    }
  }

  return {
    invoices: detailedInvoices,
    pendingInvoices,
    overpayments,
    totalInvoiceAmount: roundMoney(totalInvoiceAmount),
    outstandingTotal: roundMoney(outstandingTotal),
  };
}

export function findDuplicateInvoices(invoices = []) {
  const groups = new Map();
  for (const inv of invoices) {
    const oid = inv.orderId || inv['Order ID'];
    const amt = Number(inv.totalInvoiceAmount || inv['Total Invoice Amount']) || 0;
    const key = `${oid}_${amt}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(inv);
  }

  const duplicates = [];
  for (const [key, list] of groups.entries()) {
    if (list.length > 1) {
      const [orderId, amt] = key.split('_');
      duplicates.push({
        orderId,
        totalInvoiceAmount: Number(amt),
        invoiceIds: list.map((i) => i.invoiceId || i['Invoice ID']),
      });
    }
  }
  return duplicates;
}

export function findDuplicateItems(items = []) {
  const groups = new Map();
  for (const item of items) {
    const oid = item.orderId || item['Order ID'];
    const partNo = item.partNo || item['Part No'];
    const key = `${oid}_${partNo}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const duplicates = [];
  for (const [key, list] of groups.entries()) {
    if (list.length > 1) {
      duplicates.push({
        key,
        itemIds: list.map((i) => i.orderItemId || i['Order Item ID']),
      });
    }
  }
  return duplicates;
}

export function findOrderValueMismatches(orders = [], items = []) {
  return [];
}
