/**
 * Read-only OTD & Order Status Analytics Engine.
 * Pure functions operating strictly on normalized Google Sheets records.
 * No mutations, no fabricated values, no double-counting across partial batches.
 */

import { parseTransporter } from '../dispatch/transportMeta.mjs';

export const IST_OFFSET_MS = 19800000; // Asia/Kolkata (+05:30)

const INACTIVE_STATUS_RE = /^(cancelled|canceled|reversed|rejected|invalid)$/i;
const VERIFIED_PAYMENT_RE = /^(verified|cleared|paid|fully paid|success|completed)$/i;
const COMPLETED_DELIVERY_RE = /^(verified|completed|delivered)$/i;
const COMPLETED_DISPATCH_RE = /^(completed|dispatched)$/i;

export function round2(value) {
  return Math.round(((Number(value) || 0) + Number.EPSILON) * 100) / 100;
}

export function roundQty(value) {
  return Math.round(((Number(value) || 0) + Number.EPSILON) * 1000) / 1000;
}

export function isInactiveStatus(status) {
  return INACTIVE_STATUS_RE.test(String(status || '').trim());
}

export function isVerifiedPaymentStatus(status) {
  return VERIFIED_PAYMENT_RE.test(String(status || '').trim());
}

export function isCompletedDeliveryStatus(status) {
  return COMPLETED_DELIVERY_RE.test(String(status || '').trim());
}

export function isCompletedDispatchStatus(status) {
  return COMPLETED_DISPATCH_RE.test(String(status || '').trim());
}

export function todayIST(refDate = new Date()) {
  const ts = refDate instanceof Date ? refDate.getTime() : Date.now();
  return new Date(ts + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function normalizePartKey(partNo) {
  return String(partNo || '').replace(/\s+/g, '').trim().toUpperCase();
}

export function parseJSONSafe(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function isValidISO(str) {
  if (typeof str !== 'string') return false;
  const s = str.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function inclusiveDayCount(startISO, endISO) {
  if (!isValidISO(startISO) || !isValidISO(endISO)) return 0;
  const [y1, m1, d1] = startISO.split('-').map(Number);
  const [y2, m2, d2] = endISO.split('-').map(Number);
  const diff = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  if (diff < 0) return 0;
  return diff + 1;
}

export function isInDateRange(isoDate, dateFrom, dateTo) {
  if (!dateFrom && !dateTo) return true;
  if (!isValidISO(isoDate)) return false;
  if (dateFrom && isoDate < dateFrom) return false;
  if (dateTo && isoDate > dateTo) return false;
  return true;
}

function num(v) {
  if (v === undefined || v === null || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const parsed = Number(String(v).replace(/[₹$,\s]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(v) {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

function groupByKey(rows, keyFn) {
  const map = new Map();
  for (const row of rows || []) {
    const key = keyFn(row);
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }
  return map;
}

/**
 * Computes authoritative item-level & order-level fulfillment quantities and
 * actual batch-wise transport/delivery modes for an order.
 * Never fabricates transport modes; preserves batch-wise records for partial orders.
 */
export function computeOrderFulfillmentDetail({
  order,
  items = [],
  invoices = [],
  invoiceItems = [],
  payments = [],
  dispatches = [],
  dispatchItems = [],
  deliveries = [],
  deliveryItems = [],
}) {
  const orderId = text(order?.orderId || order?.['Order ID']);
  const orderStatus = text(order?.orderStatus || order?.['Order Status']);
  const statusLower = orderStatus.toLowerCase();

  const activeInvoices = invoices.filter((inv) => !isInactiveStatus(inv.invoiceStatus || inv['Invoice Status']));
  const activeInvoiceIds = new Set(activeInvoices.map((i) => text(i.invoiceId || i['Invoice ID'])));

  const activeDispatches = dispatches.filter((d) => !isInactiveStatus(d.dispatchStatus || d['Dispatch Status']));
  const activeDispatchIds = new Set(activeDispatches.map((d) => text(d.dispatchId || d['Dispatch ID'])));

  const activeDeliveries = deliveries.filter((d) => !isInactiveStatus(d.deliveryStatus || d['Delivery Status']));

  // Index Invoice_Items by invoice & order item
  const validInvoiceItems = invoiceItems.filter((ii) => activeInvoiceIds.has(text(ii.invoiceId || ii['Invoice ID'])));
  const invoicedQtyByInvoice = new Map();
  for (const ii of validInvoiceItems) {
    const invId = text(ii.invoiceId || ii['Invoice ID']);
    invoicedQtyByInvoice.set(invId, roundQty((invoicedQtyByInvoice.get(invId) || 0) + num(ii.quantity ?? ii.Quantity)));
  }

  // Index Dispatch_Items by invoice & dispatch
  const validDispatchItems = dispatchItems.filter((di) => {
    const did = text(di.dispatchId || di['Dispatch ID']);
    return activeDispatchIds.has(did) && !isInactiveStatus(di.status || di.Status);
  });
  const dispatchedQtyByInvoice = new Map();
  const dispatchedQtyByDispatch = new Map();
  for (const di of validDispatchItems) {
    const invId = text(di.invoiceId || di['Invoice ID']);
    const did = text(di.dispatchId || di['Dispatch ID']);
    const q = num(di.dispatchedQty ?? di['Dispatched Qty']);
    if (invId) dispatchedQtyByInvoice.set(invId, roundQty((dispatchedQtyByInvoice.get(invId) || 0) + q));
    if (did) dispatchedQtyByDispatch.set(did, roundQty((dispatchedQtyByDispatch.get(did) || 0) + q));
  }

  // Index Delivery_Items (verified/completed)
  const verifiedDeliveryIds = new Set(
    activeDeliveries
      .filter((d) => isCompletedDeliveryStatus(d.deliveryStatus || d['Delivery Status']))
      .map((d) => text(d.deliveryId || d['Delivery ID']))
  );
  const validDeliveryItems = deliveryItems.filter((di) => {
    const dlvId = text(di.deliveryId || di['Delivery ID']);
    const dst = text(di.deliveryStatus || di['Delivery Status']);
    return verifiedDeliveryIds.has(dlvId) && isCompletedDeliveryStatus(dst);
  });

  // Authoritative order-level totals (never double-count)
  const totalOrderedQty = roundQty(
    items.reduce((s, it) => s + (num(it.orderedQty ?? it['Ordered Qty']) || num(it.requiredQty ?? it['Required Qty'])), 0)
  );

  const itemInvoicedSum = roundQty(items.reduce((s, it) => s + num(it.invoicedQty ?? it['Invoiced Qty']), 0));
  const totalInvoicedQty = validInvoiceItems.length > 0
    ? roundQty(validInvoiceItems.reduce((s, ii) => s + num(ii.quantity ?? ii.Quantity), 0))
    : itemInvoicedSum;

  const itemDispatchedSum = roundQty(items.reduce((s, it) => s + num(it.dispatchedQty ?? it['Dispatched Qty']), 0));
  const dispatchRowSum = roundQty(activeDispatches.reduce((s, d) => s + num(d.dispatchQty ?? d['Dispatch Qty']), 0));
  const totalDispatchedQty = validDispatchItems.length > 0
    ? roundQty(validDispatchItems.reduce((s, di) => s + num(di.dispatchedQty ?? di['Dispatched Qty']), 0))
    : Math.max(itemDispatchedSum, dispatchRowSum);

  const itemDeliveredSum = roundQty(items.reduce((s, it) => s + num(it.deliveredQty ?? it['Delivered Qty']), 0));
  const totalDeliveredQty = validDeliveryItems.length > 0
    ? roundQty(validDeliveryItems.reduce((s, di) => s + num(di.deliveredQty ?? di['Delivered Qty']), 0))
    : itemDeliveredSum;

  const remainingDispatchQty = roundQty(Math.max(0, totalOrderedQty - totalDispatchedQty));
  const remainingInvoicedDispatchQty = roundQty(Math.max(0, totalInvoicedQty - totalDispatchedQty));
  const deliveryProgressPct = totalOrderedQty > 0
    ? Math.min(100, Math.round((totalDeliveredQty / totalOrderedQty) * 100))
    : 0;

  // Build batch-wise transport/delivery info directly from actual Dispatch & Delivery rows
  const deliveriesByDispatch = groupByKey(activeDeliveries, (d) => text(d.dispatchId || d['Dispatch ID']));
  const dispatchBatches = activeDispatches.map((d, idx) => {
    const did = text(d.dispatchId || d['Dispatch ID']);
    const linkedDeliveries = deliveriesByDispatch.get(did) || [];
    const latestDelivery = linkedDeliveries[linkedDeliveries.length - 1] || null;
    const parsedTransport = parseTransporter(d.transporter || d.Transporter);
    const parsedDeliveryTransport = parseTransporter(latestDelivery?.transporter || latestDelivery?.Transporter);
    const deliveryMode = parsedTransport.name || parsedDeliveryTransport.name || '';
    const transportPayBy = parsedTransport.payBy || parsedDeliveryTransport.payBy || '';
    const transportAmount = parsedTransport.amount !== null ? parsedTransport.amount : parsedDeliveryTransport.amount;
    return {
      batchNumber: idx + 1,
      dispatchId: did,
      dispatchNumber: text(d.dispatchNumber || d['Dispatch Number']) || did,
      invoiceId: text(d.invoiceId || d['Invoice ID']),
      dispatchDate: text(d.dispatchDate || d['Dispatch Date']),
      dispatchQty: roundQty(dispatchedQtyByDispatch.get(did) ?? num(d.dispatchQty ?? d['Dispatch Qty'])),
      dispatchStatus: text(d.dispatchStatus || d['Dispatch Status']) || 'Pending',
      deliveryMode,
      transporterName: deliveryMode,
      transportPayBy,
      transportAmount,
      vehicleNumber: text(d.vehicleNumber || d['Vehicle Number']),
      lrNumber: text(d.lrNumber || d['LR Number']),
      dispatchAddress: text(d.dispatchAddress || d['Dispatch Address']),
      deliveryStatus: latestDelivery ? text(latestDelivery.deliveryStatus || latestDelivery['Delivery Status']) : '',
      receivedBy: latestDelivery ? text(latestDelivery.receivedBy || latestDelivery['Received By']) : '',
      podNumber: latestDelivery ? text(latestDelivery.podNumber || latestDelivery['POD Number']) : '',
      deliveryDate: latestDelivery ? text(latestDelivery.deliveryDate || latestDelivery['Delivery Date']) : '',
    };
  });

  const deliveryModes = [...new Set(dispatchBatches.map((b) => b.deliveryMode).filter(Boolean))];
  const transportPayByList = [...new Set(dispatchBatches.map((b) => b.transportPayBy).filter(Boolean))];
  const recordedTransportAmounts = dispatchBatches
    .map((b) => b.transportAmount)
    .filter((amt) => amt !== null && amt !== undefined && Number.isFinite(amt));
  const totalTransportAmount = recordedTransportAmounts.length > 0
    ? round2(recordedTransportAmounts.reduce((s, amt) => s + amt, 0))
    : null;

  // Payments indexed by invoice and order
  const orderPayments = payments.filter((p) => !isInactiveStatus(p.paymentStatus || p['Payment Status']));
  const activePaymentsByInvoice = groupByKey(orderPayments, (p) => text(p.invoiceId || p['Invoice ID']));

  // Parse accounts metadata
  const accountsRecord = parseJSONSafe(order?.accounts || order?.['Accounts Record']);
  const approvalScope = parseJSONSafe(order?.accountsApprovalScope || order?.['Accounts Approval Scope']);
  const hasFulfillmentMode = Boolean(text(order?.fulfillmentMode || order?.['Fulfillment Mode']));

  // Evaluate payment-approved-but-not-yet-dispatched invoice batches (Pending Dispatch)
  const pendingDispatchInvoices = [];
  if (statusLower !== 'cancelled' && statusLower !== 'closed' && statusLower !== 'delivered') {
    for (const inv of activeInvoices) {
      const invId = text(inv.invoiceId || inv['Invoice ID']);
      const invTotal = num(inv.totalInvoiceAmount ?? inv['Total Invoice Amount']);
      const invQty = invoicedQtyByInvoice.get(invId) || 0;
      const dispQtyForInv = dispatchedQtyByInvoice.get(invId) || 0;
      const linkedDispatches = activeDispatches.filter((d) => text(d.invoiceId || d['Invoice ID']) === invId);
      const hasLegacyDispatchCompleted = linkedDispatches.some((d) =>
        isCompletedDispatchStatus(d.dispatchStatus || d['Dispatch Status'])
      );
      const hasAnyLegacyDispatchRow = linkedDispatches.length > 0;

      // Determine remaining un-dispatched qty for this invoice batch
      let batchRemainingQty = 0;
      if (invId.startsWith('FI-')) {
        batchRemainingQty = roundQty(Math.max(0, invQty - dispQtyForInv));
      } else if (hasLegacyDispatchCompleted) {
        batchRemainingQty = 0;
      } else if (hasAnyLegacyDispatchRow) {
        // Dispatch row created with Pending status — still not completed/sent to Dispatch
        const sentQty = linkedDispatches
          .filter((d) => isCompletedDispatchStatus(d.dispatchStatus || d['Dispatch Status']))
          .reduce((s, d) => s + num(d.dispatchQty ?? d['Dispatch Qty']), 0);
        const fallbackQty = invQty > 0 ? invQty : totalOrderedQty;
        batchRemainingQty = roundQty(Math.max(0, fallbackQty - sentQty));
        // If a pending dispatch row already exists, requirement says "eligible invoice batch has not yet been sent to Dispatch"
        // Exclude invoices that already have an active dispatch row created for them.
        continue;
      } else {
        batchRemainingQty = invQty > 0 ? invQty : Math.max(0, totalOrderedQty - totalDispatchedQty);
      }

      if (batchRemainingQty <= 0) continue;

      // Determine approval terms & payment verification strictly following existing rules
      const invRemark = parseJSONSafe(inv.remark || inv.Remark);
      const approval = invRemark?.approval
        || (approvalScope && approvalScope.invoiceId === invId ? approvalScope : null)
        || (accountsRecord?.status === 'Approved' ? accountsRecord : null);

      const invPayments = activePaymentsByInvoice.get(invId) || [];
      const orderUnlinkedPayments = orderPayments.filter((p) => !text(p.invoiceId || p['Invoice ID']));
      const relevantPayments = invPayments.length > 0 ? invPayments : orderUnlinkedPayments;
      const hasPendingUnverified = relevantPayments.some((p) => !isVerifiedPaymentStatus(p.paymentStatus || p['Payment Status']));
      const verifiedPaid = round2(
        relevantPayments
          .filter((p) => isVerifiedPaymentStatus(p.paymentStatus || p['Payment Status']))
          .reduce((s, p) => s + num(p.paymentAmount ?? p['Payment Amount']), 0)
      );

      let paymentApproved = false;
      const approvalType = text(approval?.type);
      const approvalStatus = text(inv.accountsApprovalStatus || inv['Accounts Approval Status'] || approval?.status);

      if (approval && approvalStatus === 'Approved' && !hasPendingUnverified) {
        if (approvalType === 'Immediate Payment') {
          paymentApproved = invTotal > 0 ? verifiedPaid >= round2(invTotal) - 0.01 : verifiedPaid > 0;
        } else if (approvalType === 'Partial Payment') {
          paymentApproved = verifiedPaid > 0;
        } else if (approvalType === 'Credit Payment') {
          paymentApproved = true;
        } else {
          // Unknown payment type — fall back to paid check
          paymentApproved = invTotal > 0 && verifiedPaid >= round2(invTotal) - 0.01;
        }
      } else if (!hasFulfillmentMode && !accountsRecord && !hasPendingUnverified) {
        // Legacy order without Accounts Record: eligible only when fully verified paid
        paymentApproved = invTotal > 0 && verifiedPaid >= round2(invTotal) - 0.01;
      }

      if (paymentApproved) {
        pendingDispatchInvoices.push({
          invoiceId: invId,
          invoiceNumber: text(inv.invoiceNumber || inv['Invoice Number']) || invId,
          remainingQty: batchRemainingQty,
          approvalType: approvalType || (verifiedPaid >= invTotal ? 'Immediate Payment' : 'Approved'),
        });
      }
    }
  }

  // Current Invoice Orders:
  // Unique non-cancelled, non-delivered, non-closed orders currently in Invoice stage
  // (awaiting invoice generation or with an active approved batch not yet moved completely to Dispatch/Delivery).
  const hasApprovedScopeAwaitingInvoice =
    approvalScope?.status === 'Approved' && !text(approvalScope?.invoiceId);
  const allOrderedDispatched = totalOrderedQty > 0 && totalDispatchedQty >= totalOrderedQty;

  const isCurrentInvoiceOrder =
    statusLower !== 'cancelled' &&
    statusLower !== 'closed' &&
    statusLower !== 'delivered' &&
    !allOrderedDispatched &&
    (
      (statusLower === 'invoice' && !pendingDispatchInvoices.length) ||
      (statusLower === 'invoice' && totalInvoicedQty < totalOrderedQty) ||
      (accountsRecord?.status === 'Approved' && !text(accountsRecord?.invoiceId) && !activeInvoices.length) ||
      hasApprovedScopeAwaitingInvoice
    );

  // Pending Dispatch:
  // Unique orders with at least one payment-approved eligible invoice batch not yet sent to Dispatch.
  const isPendingDispatchOrder =
    statusLower !== 'cancelled' &&
    statusLower !== 'closed' &&
    statusLower !== 'delivered' &&
    pendingDispatchInvoices.length > 0;

  return {
    orderId,
    totalOrderedQty,
    totalInvoicedQty,
    totalDispatchedQty,
    totalDeliveredQty,
    remainingDispatchQty,
    remainingInvoicedDispatchQty,
    deliveryProgressPct,
    deliveryModes,
    actualDeliveryMode: deliveryModes.length > 0 ? deliveryModes.join(', ') : '',
    transportPayBySummary: transportPayByList.length > 0 ? transportPayByList.join(', ') : '',
    totalTransportAmount,
    dispatchBatches,
    pendingDispatchInvoices,
    isCurrentInvoiceOrder,
    isPendingDispatchOrder,
  };
}

/**
 * Average Daily Dispatch KPI.
 * Uses actual dispatch transaction dates & quantities (never order creation dates).
 */
export function computeAverageDailyDispatch({
  dispatches = [],
  dispatchItems = [],
  ordersById = new Map(),
  dateFrom = null,
  dateTo = null,
  refDate = new Date(),
} = {}) {
  const validDispatches = dispatches.filter((d) => {
    const st = text(d.dispatchStatus || d['Dispatch Status']);
    if (isInactiveStatus(st)) return false;
    const dDate = text(d.dispatchDate || d['Dispatch Date']);
    if (!isInDateRange(dDate, dateFrom, dateTo)) return false;
    const oid = text(d.orderId || d['Order ID']);
    const parent = ordersById.get(oid);
    if (parent && text(parent.orderStatus || parent['Order Status']).toLowerCase() === 'cancelled') return false;
    return true;
  });

  const validDispatchIds = new Set(validDispatches.map((d) => text(d.dispatchId || d['Dispatch ID'])));
  const itemsByDispatch = groupByKey(
    dispatchItems.filter((di) => {
      const did = text(di.dispatchId || di['Dispatch ID']);
      return validDispatchIds.has(did) && !isInactiveStatus(di.status || di.Status);
    }),
    (di) => text(di.dispatchId || di['Dispatch ID'])
  );

  let totalDispatchedQty = 0;
  const uniqueOrderIds = new Set();
  const dispatchDates = [];

  for (const d of validDispatches) {
    const did = text(d.dispatchId || d['Dispatch ID']);
    const oid = text(d.orderId || d['Order ID']);
    const dDate = text(d.dispatchDate || d['Dispatch Date']);
    const childItems = itemsByDispatch.get(did);
    const qty = childItems && childItems.length > 0
      ? childItems.reduce((s, it) => s + num(it.dispatchedQty ?? it['Dispatched Qty']), 0)
      : num(d.dispatchQty ?? d['Dispatch Qty']);

    totalDispatchedQty += qty;
    if (oid) uniqueOrderIds.add(oid);
    if (isValidISO(dDate)) dispatchDates.push(dDate);
  }

  totalDispatchedQty = roundQty(totalDispatchedQty);

  let totalDays = 0;
  let effectiveFrom = dateFrom || null;
  let effectiveTo = dateTo || null;
  const today = todayIST(refDate);

  if (effectiveFrom && effectiveTo) {
    totalDays = inclusiveDayCount(effectiveFrom, effectiveTo);
  } else if (effectiveFrom && !effectiveTo) {
    effectiveTo = today >= effectiveFrom ? today : effectiveFrom;
    totalDays = inclusiveDayCount(effectiveFrom, effectiveTo);
  } else if (!effectiveFrom && effectiveTo) {
    const minD = dispatchDates.length ? [...dispatchDates].sort()[0] : effectiveTo;
    effectiveFrom = minD <= effectiveTo ? minD : effectiveTo;
    totalDays = inclusiveDayCount(effectiveFrom, effectiveTo);
  } else if (dispatchDates.length > 0) {
    const sorted = [...dispatchDates].sort();
    effectiveFrom = sorted[0];
    effectiveTo = sorted[sorted.length - 1];
    totalDays = inclusiveDayCount(effectiveFrom, effectiveTo);
  }

  const averageDailyDispatch = totalDays > 0 ? round2(totalDispatchedQty / totalDays) : 0;

  return {
    averageDailyDispatch,
    totalDispatchedQty,
    totalDays,
    uniqueDispatchedOrderCount: uniqueOrderIds.size,
    dateFrom: effectiveFrom,
    dateTo: effectiveTo,
  };
}

/**
 * Pending Order Demand by Part Number.
 * Aggregates remaining uninvoiced quantities across Material Available and Material Required items
 * where applicable payment requirement is still pending.
 * Excludes cancelled orders, closed/delivered orders, and fully invoiced quantities.
 */
export function computePendingDemandByPart({
  orders = [],
  items = [],
  invoices = [],
  invoiceItems = [],
  payments = [],
} = {}) {
  const activeOrders = orders.filter((o) => {
    const st = text(o.orderStatus || o['Order Status']).toLowerCase();
    return st !== 'cancelled' && st !== 'closed' && st !== 'delivered';
  });
  const orderMap = new Map(activeOrders.map((o) => [text(o.orderId || o['Order ID']), o]));

  const activeInvoices = invoices.filter((inv) => !isInactiveStatus(inv.invoiceStatus || inv['Invoice Status']));
  const activeInvoiceIds = new Set(activeInvoices.map((i) => text(i.invoiceId || i['Invoice ID'])));
  const invoicesByOrder = groupByKey(activeInvoices, (i) => text(i.orderId || i['Order ID']));

  // Compute invoiced qty per Order Item ID from active Invoice_Items
  const invoicedQtyByOrderItem = new Map();
  const ordersWithInvoiceItems = new Set();
  for (const ii of invoiceItems) {
    const invId = text(ii.invoiceId || ii['Invoice ID']);
    if (!activeInvoiceIds.has(invId)) continue;
    const orderItemId = text(ii.orderItemId || ii['Order Item ID']);
    if (!orderItemId) continue;
    ordersWithInvoiceItems.add(orderItemId);
    invoicedQtyByOrderItem.set(
      orderItemId,
      roundQty((invoicedQtyByOrderItem.get(orderItemId) || 0) + num(ii.quantity ?? ii.Quantity))
    );
  }

  // Verified payments by order
  const verifiedPaidByOrder = new Map();
  for (const p of payments) {
    if (!isVerifiedPaymentStatus(p.paymentStatus || p['Payment Status'])) continue;
    const oid = text(p.orderId || p['Order ID']);
    if (!oid) continue;
    verifiedPaidByOrder.set(oid, round2((verifiedPaidByOrder.get(oid) || 0) + num(p.paymentAmount ?? p['Payment Amount'])));
  }

  // Compute whether an order's remaining uninvoiced value is already fully paid
  const orderFullyPaid = new Map();
  const orderScopeById = new Map();
  for (const ord of activeOrders) {
    const oid = text(ord.orderId || ord['Order ID']);
    const totalVal = round2(num(ord.totalOrderAmount ?? ord['Total Order Amount']) || num(ord.orderValue ?? ord['Order Value']));
    const verifiedPaid = verifiedPaidByOrder.get(oid) || 0;
    const invSum = round2((invoicesByOrder.get(oid) || []).reduce((s, inv) => s + num(inv.totalInvoiceAmount ?? inv['Total Invoice Amount']), 0));
    const accountsRecord = parseJSONSafe(ord.accounts || ord['Accounts Record']);
    const scope = parseJSONSafe(ord.accountsApprovalScope || ord['Accounts Approval Scope']);
    orderScopeById.set(oid, scope);

    const paidCoversRemaining = totalVal > 0 && verifiedPaid >= totalVal - 0.01;
    const unlinkedAdvanceCovers = verifiedPaid > invSum && totalVal > 0 && verifiedPaid >= totalVal - 0.01;
    const approvedImmediatePaid = accountsRecord?.status === 'Approved' && accountsRecord?.type === 'Immediate Payment' && paidCoversRemaining;
    orderFullyPaid.set(oid, paidCoversRemaining || unlinkedAdvanceCovers || approvedImmediatePaid);
  }

  const partGroups = new Map();

  for (const item of items) {
    const oid = text(item.orderId || item['Order ID']);
    const ord = orderMap.get(oid);
    if (!ord) continue;

    // Exclude orders whose entire remaining value is already verified paid
    if (orderFullyPaid.get(oid)) continue;

    const itemId = text(item.orderItemId || item['Order Item ID']);
    const orderedQty = num(item.orderedQty ?? item['Ordered Qty']) || num(item.requiredQty ?? item['Required Qty']);
    const invoicedQty = ordersWithInvoiceItems.has(itemId)
      ? invoicedQtyByOrderItem.get(itemId) || 0
      : num(item.invoicedQty ?? item['Invoiced Qty']);

    const pendingQty = roundQty(Math.max(0, orderedQty - invoicedQty));
    if (pendingQty <= 0) continue;

    // If this specific item is inside an already-Approved scope whose invoice is NOT created yet
    // and whose immediate payment is already fully verified, skip it.
    const scope = orderScopeById.get(oid);
    if (
      scope &&
      scope.status === 'Approved' &&
      !text(scope.invoiceId) &&
      scope.type === 'Immediate Payment' &&
      Array.isArray(scope.items) &&
      scope.items.some((si) => text(si.id) === itemId)
    ) {
      continue;
    }

    const partNo = text(item.partNo || item['Part No']);
    if (!partNo) continue;
    const partKey = normalizePartKey(partNo);
    const description = text(item.description || item.Description);
    const shortQty = num(item.shortQty ?? item['Short Qty']);
    const availabilityStatus = shortQty > 0 ? 'Material Required' : 'Material Available';

    if (!partGroups.has(partKey)) {
      partGroups.set(partKey, {
        partKey,
        partNo,
        description,
        pendingQty: 0,
        orderIds: new Set(),
        customerIds: new Set(),
        orders: [],
      });
    }

    const entry = partGroups.get(partKey);
    if (!entry.description && description) entry.description = description;
    entry.pendingQty = roundQty(entry.pendingQty + pendingQty);
    entry.orderIds.add(oid);
    const cid = text(ord.customerId || ord['Customer ID']) || text(ord.customerName || ord['Customer Name']).toLowerCase();
    if (cid) entry.customerIds.add(cid);

    entry.orders.push({
      orderId: oid,
      orderNumber: text(ord.orderNumber || ord['Order Number']) || oid,
      customerId: text(ord.customerId || ord['Customer ID']),
      customerName: text(ord.customerName || ord['Customer Name']),
      division: text(ord.division || ord.Division),
      orderDate: text(ord.orderDate || ord['Order Date']),
      orderStatus: text(ord.orderStatus || ord['Order Status']),
      orderedQty: roundQty(orderedQty),
      invoicedQty: roundQty(invoicedQty),
      pendingQty,
      availabilityStatus,
    });
  }

  const allParts = [...partGroups.values()]
    .map((entry) => ({
      partNo: entry.partNo,
      description: entry.description || '—',
      pendingQty: entry.pendingQty,
      uniqueOrderCount: entry.orderIds.size,
      uniqueCustomerCount: entry.customerIds.size,
      orders: entry.orders.sort((a, b) => b.pendingQty - a.pendingQty),
    }))
    .sort((a, b) => {
      if (b.pendingQty !== a.pendingQty) return b.pendingQty - a.pendingQty;
      if (b.uniqueOrderCount !== a.uniqueOrderCount) return b.uniqueOrderCount - a.uniqueOrderCount;
      return a.partNo.localeCompare(b.partNo);
    });

  return {
    allParts,
    topParts: allParts.slice(0, 15),
    totalParts: allParts.length,
    totalPendingQty: roundQty(allParts.reduce((s, p) => s + p.pendingQty, 0)),
  };
}

/**
 * Top 10 Products by Ordered Quantity.
 * Aggregates identical part numbers (whitespace/case insensitive) across non-cancelled orders.
 * Deduplicates Order Item IDs so line items are never double-counted.
 */
export function computeTopProductsByOrderQty({
  orders = [],
  items = [],
} = {}) {
  const activeOrderMap = new Map();
  for (const o of orders || []) {
    const oid = text(o.orderId || o['Order ID']);
    if (!oid) continue;
    const st = text(o.orderStatus || o['Order Status']).toLowerCase();
    if (st === 'cancelled') continue;
    if (!activeOrderMap.has(oid)) activeOrderMap.set(oid, o);
  }

  const seenItemIds = new Set();
  const productGroups = new Map();

  for (const item of items || []) {
    const oid = text(item.orderId || item['Order ID']);
    const ord = activeOrderMap.get(oid);
    if (!ord) continue;

    const itemId = text(item.orderItemId || item['Order Item ID']);
    if (itemId) {
      if (seenItemIds.has(itemId)) continue;
      seenItemIds.add(itemId);
    }

    const partNo = text(item.partNo || item['Part No']);
    if (!partNo) continue;

    const orderedQty = roundQty(
      num(item.orderedQty ?? item['Ordered Qty']) || num(item.requiredQty ?? item['Required Qty'])
    );
    if (orderedQty <= 0) continue;

    const partKey = normalizePartKey(partNo);
    const description = text(item.description || item.Description);
    const invoicedQty = roundQty(num(item.invoicedQty ?? item['Invoiced Qty']));
    const dispatchedQty = roundQty(num(item.dispatchedQty ?? item['Dispatched Qty']));
    const deliveredQty = roundQty(num(item.deliveredQty ?? item['Delivered Qty']));
    const totalAmount = round2(num(item.totalAmount ?? item['Total Amount']));

    if (!productGroups.has(partKey)) {
      productGroups.set(partKey, {
        partKey,
        partNo,
        description,
        totalOrderQty: 0,
        totalInvoicedQty: 0,
        totalDispatchedQty: 0,
        totalDeliveredQty: 0,
        totalItemValue: 0,
        orderIds: new Set(),
        customerIds: new Set(),
        orders: [],
      });
    }

    const entry = productGroups.get(partKey);
    if (!entry.description && description) entry.description = description;
    entry.totalOrderQty = roundQty(entry.totalOrderQty + orderedQty);
    entry.totalInvoicedQty = roundQty(entry.totalInvoicedQty + invoicedQty);
    entry.totalDispatchedQty = roundQty(entry.totalDispatchedQty + dispatchedQty);
    entry.totalDeliveredQty = roundQty(entry.totalDeliveredQty + deliveredQty);
    entry.totalItemValue = round2(entry.totalItemValue + totalAmount);
    entry.orderIds.add(oid);

    const cid = text(ord.customerId || ord['Customer ID']) || text(ord.customerName || ord['Customer Name']).toLowerCase();
    if (cid) entry.customerIds.add(cid);

    entry.orders.push({
      orderId: oid,
      orderNumber: text(ord.orderNumber || ord['Order Number']) || oid,
      customerId: text(ord.customerId || ord['Customer ID']),
      customerName: text(ord.customerName || ord['Customer Name']),
      division: text(ord.division || ord.Division),
      orderDate: text(ord.orderDate || ord['Order Date']),
      orderStatus: text(ord.orderStatus || ord['Order Status']),
      orderedQty,
      invoicedQty,
      dispatchedQty,
      deliveredQty,
      totalAmount,
    });
  }

  const allProducts = [...productGroups.values()]
    .map((entry) => ({
      partNo: entry.partNo,
      description: entry.description || '—',
      totalOrderQty: entry.totalOrderQty,
      totalInvoicedQty: entry.totalInvoicedQty,
      totalDispatchedQty: entry.totalDispatchedQty,
      totalDeliveredQty: entry.totalDeliveredQty,
      totalItemValue: entry.totalItemValue,
      uniqueOrderCount: entry.orderIds.size,
      uniqueCustomerCount: entry.customerIds.size,
      orders: entry.orders.sort((a, b) => b.orderedQty - a.orderedQty),
    }))
    .sort((a, b) => {
      if (b.totalOrderQty !== a.totalOrderQty) return b.totalOrderQty - a.totalOrderQty;
      if (b.uniqueOrderCount !== a.uniqueOrderCount) return b.uniqueOrderCount - a.uniqueOrderCount;
      return a.partNo.localeCompare(b.partNo);
    })
    .map((p, idx) => ({ ...p, rank: idx + 1 }));

  return {
    allProducts,
    topProducts: allProducts.slice(0, 10),
    totalProducts: allProducts.length,
    totalOrderedQty: roundQty(allProducts.reduce((s, p) => s + p.totalOrderQty, 0)),
  };
}

const MONTH_LABELS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Resolves inclusive YYYY-MM-DD date boundaries for the Target vs Achievement filter.
 * Modes: 'day' | 'month' | 'year' | 'custom'. Defaults to current IST month.
 */
export function resolveTargetPeriodRange({
  mode = 'month',
  date = '',
  month = null, // 1..12
  year = null,
  from = '',
  to = '',
  refDate = new Date(),
} = {}) {
  const today = todayIST(refDate);
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  const mMode = String(mode || 'month').trim().toLowerCase();

  if (mMode === 'day') {
    const dayISO = isValidISO(text(date)) ? text(date) : today;
    return {
      mode: 'day',
      dateFrom: dayISO,
      dateTo: dayISO,
      valid: true,
      error: '',
      label: dayISO,
    };
  }

  if (mMode === 'year') {
    const yr = Number.isInteger(Number(year)) && Number(year) >= 2000 && Number(year) <= 2100
      ? Number(year)
      : currentYear;
    return {
      mode: 'year',
      dateFrom: `${yr}-01-01`,
      dateTo: `${yr}-12-31`,
      valid: true,
      error: '',
      label: String(yr),
    };
  }

  if (mMode === 'custom') {
    const f = text(from);
    const t = text(to);
    if (!f && !t) {
      return {
        mode: 'custom',
        dateFrom: '',
        dateTo: '',
        valid: false,
        error: 'Please select From Date and To Date.',
        label: 'Custom Date',
      };
    }
    if ((f && !isValidISO(f)) || (t && !isValidISO(t))) {
      return {
        mode: 'custom',
        dateFrom: '',
        dateTo: '',
        valid: false,
        error: 'Please select valid dates.',
        label: 'Custom Date',
      };
    }
    const effectiveFrom = f || t;
    const effectiveTo = t || f;
    if (effectiveFrom > effectiveTo) {
      return {
        mode: 'custom',
        dateFrom: effectiveFrom,
        dateTo: effectiveTo,
        valid: false,
        error: 'From Date cannot be after To Date.',
        label: 'Invalid Range',
      };
    }
    return {
      mode: 'custom',
      dateFrom: effectiveFrom,
      dateTo: effectiveTo,
      valid: true,
      error: '',
      label: effectiveFrom === effectiveTo ? effectiveFrom : `${effectiveFrom} to ${effectiveTo}`,
    };
  }

  // Default: 'month'
  const yr = Number.isInteger(Number(year)) && Number(year) >= 2000 && Number(year) <= 2100
    ? Number(year)
    : currentYear;
  const mo = Number.isInteger(Number(month)) && Number(month) >= 1 && Number(month) <= 12
    ? Number(month)
    : currentMonth;
  const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
  return {
    mode: 'month',
    dateFrom: `${yr}-${pad2(mo)}-01`,
    dateTo: `${yr}-${pad2(mo)}-${pad2(lastDay)}`,
    valid: true,
    error: '',
    label: `${MONTH_LABELS[mo - 1]} ${yr}`,
  };
}

/**
 * Target vs Achievement calculation (read-only).
 * - Deduplicates by unique Order ID so items, invoices, or partial batches never double-count.
 * - Excludes Cancelled orders.
 * - Includes all non-cancelled orders regardless of stock availability or fulfillment stage.
 * - Uses original Order Date with inclusive date boundaries.
 * - Never caps Achievement % at 100% and handles empty/zero/negative/invalid targets safely.
 */
export function computeTargetVsAchievement({
  orders = [],
  division = 'All Divisions',
  dateFrom = null,
  dateTo = null,
  targetAmount = '',
} = {}) {
  const divFilter = text(division);
  const isAllDivisions = !divFilter || /^all(\s+divisions)?$/i.test(divFilter);

  const rawTargetStr = targetAmount === null || targetAmount === undefined ? '' : String(targetAmount).replace(/[,₹\s]/g, '').trim();
  let parsedTarget = 0;
  let targetError = '';
  if (rawTargetStr !== '') {
    const n = Number(rawTargetStr);
    if (!Number.isFinite(n)) {
      targetError = 'Please enter a valid positive number.';
    } else if (n < 0) {
      targetError = 'Target amount must be greater than zero.';
    } else if (n === 0) {
      targetError = 'Target amount must be greater than zero.';
    } else {
      parsedTarget = round2(n);
    }
  }
  const hasValidTarget = parsedTarget > 0;

  const seenOrderIds = new Set();
  const eligibleOrders = [];
  let achievedAmount = 0;

  for (const ord of orders || []) {
    const oid = text(ord.orderId || ord['Order ID']);
    if (!oid || seenOrderIds.has(oid)) continue;

    const status = text(ord.orderStatus || ord['Order Status']);
    if (status.toLowerCase() === 'cancelled') continue;

    const ordDiv = text(ord.division || ord.Division);
    if (!isAllDivisions && ordDiv.toLowerCase() !== divFilter.toLowerCase()) continue;

    const ordDate = text(ord.orderDate || ord['Order Date']);
    if ((dateFrom || dateTo) && !isInDateRange(ordDate, dateFrom, dateTo)) continue;

    seenOrderIds.add(oid);

    const gstInclusiveVal = round2(
      num(ord.totalOrderAmount ?? ord['Total Order Amount']) ||
      num(ord.orderValue ?? ord['Order Value'])
    );
    achievedAmount = round2(achievedAmount + gstInclusiveVal);

    eligibleOrders.push({
      orderId: oid,
      orderNumber: text(ord.orderNumber || ord['Order Number']) || oid,
      customerName: text(ord.customerName || ord['Customer Name']),
      division: ordDiv,
      orderDate: ordDate,
      orderStatus: status,
      totalOrderAmount: gstInclusiveVal,
    });
  }

  eligibleOrders.sort((a, b) => String(b.orderDate || '').localeCompare(String(a.orderDate || '')));

  const remainingTarget = hasValidTarget ? round2(Math.max(parsedTarget - achievedAmount, 0)) : 0;
  const achievementPct = hasValidTarget ? round2((achievedAmount / parsedTarget) * 100) : 0;
  const remainingPct = hasValidTarget ? round2(Math.max(100 - achievementPct, 0)) : 0;
  const excessAchievement = hasValidTarget ? round2(Math.max(achievedAmount - parsedTarget, 0)) : 0;

  const status = !hasValidTarget
    ? 'Target Not Set'
    : achievedAmount >= parsedTarget
      ? 'Target Achieved'
      : 'Target Pending';

  return {
    division: isAllDivisions ? 'All Divisions' : divFilter,
    dateFrom: dateFrom || null,
    dateTo: dateTo || null,
    targetAmount: parsedTarget,
    hasValidTarget,
    targetError,
    achievedAmount,
    remainingTarget,
    achievementPct,
    remainingPct,
    excessAchievement,
    status,
    uniqueOrderCount: eligibleOrders.length,
    orders: eligibleOrders,
  };
}

/**
 * Top 10 Customers by GST-inclusive Order Value, grouped dynamically per Division.
 * Deduplicates by unique Order ID so multiple items, invoices, or partial batches
 * never double-count order values.
 */
export function computeTopCustomersByDivision(orders = []) {
  const seenOrders = new Set();
  const byDivision = new Map();

  for (const ord of orders) {
    const oid = text(ord.orderId || ord['Order ID']);
    if (!oid || seenOrders.has(oid)) continue;
    const status = text(ord.orderStatus || ord['Order Status']).toLowerCase();
    if (status === 'cancelled') continue;
    seenOrders.add(oid);

    const division = text(ord.division || ord.Division) || 'Unassigned';
    const customerId = text(ord.customerId || ord['Customer ID']);
    const customerName = text(ord.customerName || ord['Customer Name']) || customerId || 'Unknown Customer';
    const customerKey = customerId || customerName.toLowerCase();
    const gstInclusiveValue = round2(
      num(ord.totalOrderAmount ?? ord['Total Order Amount']) ||
      num(ord.orderValue ?? ord['Order Value'])
    );

    if (!byDivision.has(division)) byDivision.set(division, new Map());
    const custMap = byDivision.get(division);

    if (!custMap.has(customerKey)) {
      custMap.set(customerKey, {
        customerId: customerId || customerKey,
        customerName,
        totalOrderValue: 0,
        uniqueOrderCount: 0,
        orders: [],
      });
    }

    const cust = custMap.get(customerKey);
    cust.totalOrderValue = round2(cust.totalOrderValue + gstInclusiveValue);
    cust.uniqueOrderCount += 1;
    cust.orders.push({
      orderId: oid,
      orderNumber: text(ord.orderNumber || ord['Order Number']) || oid,
      orderDate: text(ord.orderDate || ord['Order Date']),
      orderStatus: text(ord.orderStatus || ord['Order Status']),
      totalOrderAmount: gstInclusiveValue,
    });
  }

  // Order divisions cleanly: known order first if present, then alphabetical
  const preferredOrder = ['PTS', 'MRS', 'CHS', 'RDT'];
  const divisionNames = [...byDivision.keys()].sort((a, b) => {
    const ia = preferredOrder.indexOf(a);
    const ib = preferredOrder.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.localeCompare(b);
  });

  return divisionNames.map((division) => {
    const custList = [...byDivision.get(division).values()]
      .sort((a, b) => {
        if (b.totalOrderValue !== a.totalOrderValue) return b.totalOrderValue - a.totalOrderValue;
        return a.customerName.localeCompare(b.customerName);
      });
    const top10 = custList.slice(0, 10).map((c, idx) => ({
      ...c,
      rank: idx + 1,
      orders: c.orders.sort((a, b) => String(b.orderDate || '').localeCompare(String(a.orderDate || ''))),
    }));
    const divisionTotalValue = round2(custList.reduce((s, c) => s + c.totalOrderValue, 0));
    const divisionOrderCount = custList.reduce((s, c) => s + c.uniqueOrderCount, 0);
    return {
      division,
      totalCustomers: custList.length,
      divisionTotalValue,
      divisionOrderCount,
      customers: top10,
    };
  });
}

function dayDiffISO(fromISO, toISO) {
  if (!isValidISO(fromISO) || !isValidISO(toISO)) return null;
  const [y1, m1, d1] = fromISO.split('-').map(Number);
  const [y2, m2, d2] = toISO.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

/**
 * Computes delivery timeliness (Early / On Time / Late / Overdue / Due Today / On Track)
 * comparing actual delivery date (or today in IST for undelivered orders) against
 * the authoritative expected delivery date. Never fabricates missing dates.
 */
export function computeDeliveryTimeliness({
  orderStatus = '',
  expectedDeliveryDate = '',
  actualDeliveryDate = '',
  totalOrderedQty = 0,
  totalDeliveredQty = 0,
  expectedDateSource = '',
  today = todayIST(),
} = {}) {
  const statusLower = text(orderStatus).toLowerCase();
  const expectedISO = isValidISO(text(expectedDeliveryDate)) ? text(expectedDeliveryDate) : '';
  const actualISO = isValidISO(text(actualDeliveryDate)) ? text(actualDeliveryDate) : '';
  const isDelivered =
    statusLower === 'delivered' ||
    statusLower === 'closed' ||
    (totalOrderedQty > 0 && totalDeliveredQty >= totalOrderedQty);

  if (statusLower === 'cancelled') {
    return {
      status: 'Cancelled',
      category: 'cancelled',
      label: 'Cancelled',
      daysVariance: null,
      expectedDate: expectedISO,
      actualDate: actualISO,
      expectedDateSource: expectedISO ? expectedDateSource : '',
    };
  }

  if (!expectedISO) {
    return {
      status: 'No Expected Date',
      category: 'missing',
      label: 'No Expected Date',
      daysVariance: null,
      expectedDate: '',
      actualDate: actualISO,
      expectedDateSource: '',
    };
  }

  if (isDelivered && actualISO) {
    const diff = dayDiffISO(expectedISO, actualISO); // positive = late, negative = early
    if (diff === 0) {
      return {
        status: 'On Time',
        category: 'onTime',
        label: 'Delivered On Time',
        daysVariance: 0,
        expectedDate: expectedISO,
        actualDate: actualISO,
        expectedDateSource,
      };
    }
    if (diff < 0) {
      const days = Math.abs(diff);
      return {
        status: 'Early',
        category: 'early',
        label: `${days} day${days === 1 ? '' : 's'} Early`,
        daysVariance: diff,
        expectedDate: expectedISO,
        actualDate: actualISO,
        expectedDateSource,
      };
    }
    return {
      status: 'Late',
      category: 'late',
      label: `${diff} day${diff === 1 ? '' : 's'} Late`,
      daysVariance: diff,
      expectedDate: expectedISO,
      actualDate: actualISO,
      expectedDateSource,
    };
  }

  if (isDelivered && !actualISO) {
    return {
      status: 'Delivered (No Date)',
      category: 'missing',
      label: 'Delivered (date unavailable)',
      daysVariance: null,
      expectedDate: expectedISO,
      actualDate: '',
      expectedDateSource,
    };
  }

  // Active / undelivered / partially delivered order: compare today vs expectedDate
  const diffFromToday = dayDiffISO(expectedISO, today);
  if (diffFromToday > 0) {
    return {
      status: 'Overdue',
      category: 'late',
      label: `Overdue by ${diffFromToday} day${diffFromToday === 1 ? '' : 's'}`,
      daysVariance: diffFromToday,
      expectedDate: expectedISO,
      actualDate: actualISO,
      expectedDateSource,
    };
  }
  if (diffFromToday === 0) {
    return {
      status: 'Due Today',
      category: 'onTrack',
      label: 'Due Today',
      daysVariance: 0,
      expectedDate: expectedISO,
      actualDate: actualISO,
      expectedDateSource,
    };
  }
  const daysLeft = Math.abs(diffFromToday);
  return {
    status: 'On Track',
    category: 'onTrack',
    label: `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`,
    daysVariance: diffFromToday,
    expectedDate: expectedISO,
    actualDate: actualISO,
    expectedDateSource,
  };
}

/**
 * Extracts Expected Delivery Date from a Customers sheet row tolerantly
 * (handles casing/spacing differences without modifying the sheet).
 */
export function extractExpectedDeliveryDateRaw(row) {
  if (!row || typeof row !== 'object') return '';
  const candidates = [
    'expected delivery date',
    'expected del date',
    'expected delivery',
    'exp delivery date',
    'exp. delivery date',
  ];
  for (const [k, v] of Object.entries(row)) {
    const norm = String(k || '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (candidates.includes(norm) && v !== undefined && v !== null && String(v).trim() !== '') {
      return v;
    }
  }
  return '';
}

/**
 * Computes On-Time Delivery % KPI across orders.
 * Delivered On Time or Early (actualDate <= expectedDate) counts as On-Time.
 * Example: order on 1st, expected on 5th, delivered on 4th or 5th => ON TIME.
 */
export function computeOnTimeDeliverySummary(timelinessList = []) {
  let onTimeCount = 0;
  let earlyCount = 0;
  let lateCount = 0;
  let overdueCount = 0;
  let missingExpectedDateCount = 0;

  for (const tm of timelinessList) {
    if (!tm || tm.status === 'Cancelled') continue;
    if (tm.status === 'On Time') onTimeCount += 1;
    else if (tm.status === 'Early') earlyCount += 1;
    else if (tm.status === 'Late') lateCount += 1;
    else if (tm.status === 'Overdue') overdueCount += 1;
    else if (tm.status === 'No Expected Date' || tm.status === 'Delivered (No Date)') {
      missingExpectedDateCount += 1;
    }
  }

  const onTimeOrEarlyCount = onTimeCount + earlyCount;
  const eligibleDeliveredCount = onTimeOrEarlyCount + lateCount;
  const onTimeDeliveryPct =
    eligibleDeliveredCount > 0 ? round2((onTimeOrEarlyCount / eligibleDeliveredCount) * 100) : null;

  return {
    onTimeDeliveryPct,
    onTimeOrEarlyCount,
    onTimeCount,
    earlyCount,
    lateCount,
    overdueCount,
    eligibleDeliveredCount,
    missingExpectedDateCount,
  };
}

/**
 * Strictly non-overlapping dashboard KPI buckets guaranteeing BOTH equations:
 *   1. Total Orders = Total Invoice + Available + Material Required + Closed + Cancelled
 *   2. Total Invoice = Invoiced (Pending Dispatch) + Dispatch & Delivery + Delivered
 *
 * Rules:
 * - Orders still pending in Accounts (not yet approved, no active invoice/dispatch/delivery)
 *   are NOT counted in Total Invoice; they remain in Available or Material Required.
 * - Orders approved by Accounts (or with an active invoice/dispatch/delivery) enter Total Invoice
 *   and land in EXACTLY ONE of:
 *     - Delivered (fully delivered)
 *     - Dispatch & Delivery (active dispatch or delivery, not yet delivered)
 *     - Invoiced (Pending Dispatch) (approved / invoiced, not yet sent to Dispatch)
 */
export function partitionDashboardOrderBuckets({
  orders = [],
  itemsByOrder = new Map(),
  activeInvoicesByOrder = new Map(),
  activeDispatchesByOrder = new Map(),
  activeDeliveriesByOrder = new Map(),
  pipelineAssignments = new Map(),
} = {}) {
  const INVOICE_LIFECYCLE_STATUSES = new Set([
    'invoice',
    'payment',
    'dispatch',
    'delivery',
    'partially delivered',
    'delivered',
  ]);
  const MR_PRE_INVOICE_STATUSES = new Set(['material required', 'order to company']);

  const totalInvoicedOrders = [];
  const materialAvailableNotInvoicedOrders = [];
  const materialRequiredNotInvoicedOrders = [];
  const invoicedPendingDispatchOrders = [];
  const dispatchDeliveryOrders = [];
  const deliveredOrders = [];
  const closedOrders = [];
  const cancelledOrders = [];

  let accountsInAvailableCount = 0;
  let accountsInMRCount = 0;
  let dispatchDeliveryDispatchCount = 0;
  let dispatchDeliveryDeliveryCount = 0;

  for (const o of orders) {
    const oid = o.orderId;
    const st = String(o.orderStatus || '').trim().toLowerCase();

    if (st === 'cancelled') {
      cancelledOrders.push(o);
      continue;
    }
    if (st === 'closed') {
      closedOrders.push(o);
      continue;
    }

    const acctStatus = String(o.accounts?.status || '').trim().toLowerCase();
    const hasInvoice = activeInvoicesByOrder.has(oid);
    const hasDispatch = activeDispatchesByOrder.has(oid);
    const hasDelivery = activeDeliveriesByOrder.has(oid);
    const stage = pipelineAssignments.get(oid);

    const hasEnteredInvoice =
      INVOICE_LIFECYCLE_STATUSES.has(st) ||
      hasInvoice ||
      hasDispatch ||
      hasDelivery ||
      acctStatus === 'approved';

    if (!hasEnteredInvoice) {
      const oItems = itemsByOrder.get(oid) || [];
      const isMR =
        MR_PRE_INVOICE_STATUSES.has(st) ||
        oItems.some((it) => Number(it.shortQty || 0) > 0) ||
        stage === 'Material Required';
      const isInAccounts = st === 'accounts';

      if (isMR) {
        materialRequiredNotInvoicedOrders.push(o);
        if (isInAccounts) accountsInMRCount += 1;
      } else {
        materialAvailableNotInvoicedOrders.push(o);
        if (isInAccounts) accountsInAvailableCount += 1;
      }
      continue;
    }

    totalInvoicedOrders.push(o);

    if (stage === 'Delivered' || st === 'delivered') {
      deliveredOrders.push(o);
      continue;
    }

    const isInDispatchOrDelivery =
      stage === 'Dispatch' ||
      stage === 'Delivery' ||
      st === 'dispatch' ||
      st === 'delivery' ||
      st === 'partially delivered' ||
      hasDispatch ||
      hasDelivery;

    if (isInDispatchOrDelivery) {
      dispatchDeliveryOrders.push(o);
      const isDelivery =
        stage === 'Delivery' ||
        st === 'delivery' ||
        st === 'partially delivered' ||
        hasDelivery;
      if (isDelivery) dispatchDeliveryDeliveryCount += 1;
      else dispatchDeliveryDispatchCount += 1;
      continue;
    }

    invoicedPendingDispatchOrders.push(o);
  }

  return {
    totalInvoicedOrders,
    materialAvailableNotInvoicedOrders,
    materialRequiredNotInvoicedOrders,
    invoicedPendingDispatchOrders,
    dispatchDeliveryOrders,
    deliveredOrders,
    closedOrders,
    cancelledOrders,
    accountsInAvailableCount,
    accountsInMRCount,
    dispatchDeliveryDispatchCount,
    dispatchDeliveryDeliveryCount,
  };
}
