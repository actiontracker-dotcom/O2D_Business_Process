/**
 * OTD Dashboard metrics computation and pipeline classification utilities.
 */

export const PIPELINE_STAGE_LABELS = [
  'Orders',
  'Processing',
  'Ready for Billing',
  'MRs',
  'Invoice',
  'Payment',
  'Dispatch',
  'Pending Deliveries',
  'Delivered',
  'Closed',
];

export const ACTIVE_PIPELINE_STAGES = new Set([
  'Orders',
  'Processing',
  'Ready for Billing',
  'MRs',
  'Invoice',
  'Payment',
  'Dispatch',
  'Pending Deliveries',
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
  return st === 'verified' || st === 'cleared' || st === 'success' || st === 'completed';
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
  return st === 'processing' || st === 'won' || st === 'new' || st === 'material available' || st === 'ready for billing';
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

export function classifyOrderForPipeline(ord, context = {}) {
  const notes = [];
  const statusRaw = String(ord.orderStatus || ord['Order Status'] || '').trim();
  const status = statusRaw.toLowerCase();

  const dispatches = context.dispatches || [];
  const deliveries = context.deliveries || [];

  const hasDelivery = orderHasCompletedDelivery(ord, deliveries);
  const hasDispatch = orderHasCompletedDispatch(ord, dispatches);

  // 1. Terminal / Closed
  if (status === 'closed') {
    return { bucket: 'Closed', notes };
  }

  if (status === 'cancelled') {
    return { bucket: 'Cancelled', notes };
  }

  // 2. Delivery completed
  if (hasDelivery || status === 'delivered') {
    if (!hasDelivery && status === 'delivered') {
      notes.push('Delivered status without a completed Delivery record');
    } else if (hasDelivery && status !== 'delivered') {
      notes.push(`Order status "${statusRaw}" is stale; delivery is completed.`);
    }
    return { bucket: 'Delivered', notes };
  }

  // 3. Pending Deliveries
  if (status === 'delivery' || (hasDispatch && !hasDelivery)) {
    if (!hasDispatch && status === 'delivery') {
      notes.push('Delivery status without a completed Dispatch record');
    }
    if (!hasDelivery && status === 'delivery') {
      notes.push('Delivery status without a completed Delivery record');
    }
    return { bucket: 'Pending Deliveries', notes };
  }

  // 4. Dispatch
  if (status === 'dispatch') {
    const hasRow = dispatches.length > 0;
    if (!hasRow) {
      notes.push('Dispatch status without a Dispatch record');
    }
    return { bucket: 'Dispatch', notes };
  }

  // 5. Payment / Invoice
  if (status === 'payment') {
    const invoices = context.invoices || [];
    const hasInvoice = invoices.length > 0;
    if (!hasInvoice) {
      notes.push('Payment status without an Invoice record');
    }
    return { bucket: 'Payment', notes };
  }

  if (status === 'invoice') {
    return { bucket: 'Invoice', notes };
  }

  // 6. Pre-invoice
  if (status === 'material available') {
    return { bucket: 'Ready for Billing', notes };
  }

  if (status === 'material required') {
    return { bucket: 'MRs', notes };
  }

  if (status === 'processing' || status === 'won' || status === 'new' || status === '') {
    return { bucket: 'Processing', notes };
  }

  return { bucket: null, notes, unrecognised: true, statusRaw };
}

export function computePipeline(orders = [], contextByOrder = {}) {
  const stages = {
    Orders: 0,
    Processing: 0,
    'Ready for Billing': 0,
    MRs: 0,
    Invoice: 0,
    Payment: 0,
    Dispatch: 0,
    'Pending Deliveries': 0,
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
      continue;
    }

    if (!res.bucket) {
      unresolved.push({
        orderId: oid,
        orderStatus: ord.orderStatus || ord['Order Status'],
        reason: `Unrecognised lifecycle status "${res.statusRaw}"`,
      });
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
