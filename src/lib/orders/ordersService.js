import { readSheet, getRows, appendRows, updateRow, updateRows, ensureColumns, invalidateSheetCache } from '../googleSheets/googleSheetsService.js';
import { SHEET_NAMES } from '../googleSheets/sheetConfig.js';
import { generateId } from '../ids.js';
import {
  parseNumber, parseNumberOrZero, parseText, normalizeExcelDate, formatDisplayDate, resolveEffectivePrice,
} from '../googleSheets/sheetHelpers.js';
import { logActivity } from '../activityLog.js';
import { loadInventory, findByPartNo } from '../inventory/inventoryService.js';
import { triggerEmailNotification, EMAIL_EVENTS } from '../email/emailService.js';
import {
  LIFECYCLE, normalizeLifecycle, isTerminal, isStockCheckProtected,
  assertTransition, lifecycleAfterDelivery, stageForStatus, PRE_INVOICE_STATUSES,
} from './orderLifecycle.js';
import { resolveDateRange, isDateInRange } from '../utils/datePresets.js';
import { createMaterialRequest, resolveMaterialRequestForOrder } from '../materialRequests/materialRequestsService.js';
import { recalculateAllStockReservations } from './reservationService.js';
import { getFinancialSummaryEngine } from '../payments/financialSummaryService.js';
import {
  computeOrderFulfillmentDetail,
  computeDeliveryTimeliness,
  computeOnTimeDeliverySummary,
  extractExpectedDeliveryDateRaw,
} from '../otdDashboard/analytics.mjs';
import { listUsers } from '../users/usersService.js';
import { parseTransporter } from '../dispatch/transportMeta.mjs';

async function rejectManagedOrderMutation(orderId) {
  const rows = await getRows(SHEET_NAMES.ORDERS, { forceRefresh: true });
  if (rows.some(r => r['Order ID'] === orderId && r['Fulfillment Mode'])) throw new Error('Use the order fulfillment controls to change quantities or lifecycle for this order.');
}

// Additive fulfillment-tracking columns on Order_Items (partial batches).
// Never reorders or rewrites existing columns — see ensureColumns.
const ORDER_ITEM_FULFILLMENT_COLUMNS = ['Invoiced Qty', 'Dispatched Qty', 'Delivered Qty'];

async function ensureOrderItemFulfillmentColumns() {
  try {
    await ensureColumns(SHEET_NAMES.ORDER_ITEMS, ORDER_ITEM_FULFILLMENT_COLUMNS);
  } catch (err) {
    console.warn('[orders] Could not ensure fulfillment columns:', err.message);
  }
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// In-process mutex so concurrent sync requests never double-create an order
// (the Google Sheets duplicate check is read-then-write, so it needs to be
// serialized at the application level too).
let syncQueue = Promise.resolve();

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

/** Converts an ISO date (YYYY-MM-DD) to the sheet's display format (d-MMM-yy). */
function isoToSheetDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d || m < 1 || m > 12) return '';
  return `${d}-${MONTH_NAMES[m - 1]}-${String(y).slice(2)}`;
}

/** Finds the column descriptor for a normalized header, or undefined. */
function columnFor(headerIndex, baseNormalized) {
  return headerIndex.find((h) => h.baseNormalized === baseNormalized);
}

function cell(rowArray, col) {
  return col ? rowArray[col.colIndex] : undefined;
}

function numOrBlank(value) {
  const n = parseNumber(value);
  return n === null ? '' : n;
}

/** Stable order key used for duplicate detection: Quotation No + Order Number. */
function orderKey(quotationNo, orderNumber) {
  return `${String(quotationNo || '').trim()}::${String(orderNumber || '').trim()}`;
}

/**
 * Reads all Order_Items once and groups them by Order ID.
 * Returns Map<orderId, { items: Array, sumBasic: number, sumGst: number, sumTotal: number }>
 */
async function getAllOrderItemsGrouped() {
  const rows = await getRows(SHEET_NAMES.ORDER_ITEMS);
  const grouped = new Map();
  for (const row of rows) {
    const oid = parseText(row['Order ID']);
    if (!oid) continue;
    if (!grouped.has(oid)) grouped.set(oid, []);
    grouped.get(oid).push(row);
  }
  const sums = new Map();
  for (const [oid, items] of grouped) {
    let sumBasic = 0;
    let sumGst = 0;
    let sumTotal = 0;
    for (const item of items) {
      let b = parseNumberOrZero(item['Basic Amount']);
      const qty = parseNumberOrZero(item['Ordered Qty']) || parseNumberOrZero(item['Required Qty']);
      const unitPrice = parseNumberOrZero(item['Unit Price']);
      const otherRate = parseNumberOrZero(item['Other Rate']);
      const effectivePrice = resolveEffectivePrice(unitPrice, otherRate);
      const discount = parseNumberOrZero(item['Discount']);

      if (b <= 0 && qty > 0 && effectivePrice > 0) {
        b = Math.max(0, qty * effectivePrice - discount);
      }

      let g = parseNumberOrZero(item['GST Amount']);
      const gstRate = parseNumberOrZero(item['GST Rate']);
      if (g <= 0 && b > 0 && gstRate > 0) {
        g = (b * gstRate) / 100;
      }

      let t = parseNumberOrZero(item['Total Amount']);
      if (t <= 0) {
        t = b + g;
      }

      sumBasic += b;
      sumGst += g;
      sumTotal += t;
    }
    sums.set(oid, { items, sumBasic, sumGst, sumTotal });
  }
  return sums;
}

/**
 * Calculates customer previous outstanding balances across all orders, invoices, and payments.
 * Returns a resolver function getCustomerOutstanding(currentOrderId, customerId, customerName)
 */
export async function buildCustomerOutstandingCalculator({ ordersRows, invoiceRows, paymentRows } = {}) {
  const allOrders = ordersRows || (await getRows(SHEET_NAMES.ORDERS).catch(() => []));
  const allInvoices = invoiceRows || (await getRows(SHEET_NAMES.INVOICES).catch(() => []));
  const allPayments = paymentRows || (await getRows(SHEET_NAMES.PAYMENTS).catch(() => []));

  // 1. Build Invoice ID -> Order ID map & Order ID -> Active Invoices list map
  const invoiceToOrderMap = new Map();
  const orderInvoicesMap = new Map();

  for (const inv of allInvoices) {
    const invId = parseText(inv['Invoice ID']);
    const oid = parseText(inv['Order ID']);
    const status = parseText(inv['Invoice Status']).toLowerCase();

    if (invId && oid) {
      invoiceToOrderMap.set(invId, oid);
    }

    if (oid && status !== 'cancelled') {
      if (!orderInvoicesMap.has(oid)) {
        orderInvoicesMap.set(oid, []);
      }
      orderInvoicesMap.get(oid).push({
        invoiceId: invId,
        invoiceNumber: parseText(inv['Invoice Number']) || invId,
        invoiceAmount: parseNumberOrZero(inv['Total Invoice Amount']),
        invoiceDate: normalizeExcelDate(inv['Invoice Date']) || parseText(inv['Invoice Date']) || '',
      });
    }
  }

  // 2. Build Invoice ID / Order ID -> Verified Payments Total
  const verifiedPaymentsMap = new Map(); // key = invoiceId or orderId

  for (const p of allPayments) {
    const pStatus = parseText(p['Payment Status']).toLowerCase();
    // Strictly require verified/cleared/paid status according to O2D Payment rules
    if (pStatus === 'verified' || pStatus === 'cleared' || pStatus === 'paid') {
      const pAmt = parseNumberOrZero(p['Payment Amount']);
      const invId = parseText(p['Invoice ID']);
      const oid = parseText(p['Order ID']) || (invId ? invoiceToOrderMap.get(invId) : '');

      if (invId) {
        verifiedPaymentsMap.set(`inv:${invId}`, (verifiedPaymentsMap.get(`inv:${invId}`) || 0) + pAmt);
      }
      if (oid) {
        verifiedPaymentsMap.set(`ord:${oid}`, (verifiedPaymentsMap.get(`ord:${oid}`) || 0) + pAmt);
      }
    }
  }

  // 3. Process Orders to build Customer Orders Map
  const customerOrdersMap = new Map();

  function getCustomerKeys(cid, cname) {
    const keys = [];
    const cleanId = String(cid || '').trim().toLowerCase();
    if (cleanId) keys.push(`id:${cleanId}`);
    const cleanName = String(cname || '').trim().toLowerCase();
    if (cleanName) keys.push(`name:${cleanName}`);
    return keys;
  }

  for (const r of allOrders) {
    const oid = parseText(r['Order ID']);
    if (!oid) continue;

    const st = normalizeLifecycle(parseText(r['Order Status']));
    if (st === 'Cancelled') continue; // Exclude cancelled orders

    const cid = parseText(r['Customer ID']);
    const cname = parseText(r['Customer Name']);
    const ckeys = getCustomerKeys(cid, cname);
    if (ckeys.length === 0) continue;

    const orderDate = normalizeExcelDate(r['Order Date']) || parseText(r['Order Date']) || '';
    const orderVal = parseNumber(r['Total Order Amount']) || parseNumber(r['Order Value']) || 0;

    // Check if order has active invoices in Invoices sheet
    const activeInvoices = orderInvoicesMap.get(oid) || [];

    let totalBilled = 0;
    let totalPaid = 0;
    let outstanding = 0;

    if (activeInvoices.length > 0) {
      // Invoiced order: calculate receivable and verified payments per active invoice
      for (const inv of activeInvoices) {
        const invAmt = inv.invoiceAmount;
        const paidForInv = verifiedPaymentsMap.get(`inv:${inv.invoiceId}`) || 0;
        const paidForOrd = verifiedPaymentsMap.get(`ord:${oid}`) || 0;
        const paid = Math.max(paidForInv, paidForOrd);

        totalBilled += invAmt;
        totalPaid += paid;
        outstanding += Math.max(0, invAmt - paid);
      }
    } else {
      // Uninvoiced order:
      // Orders in early pipeline stages (Won, Processing, Material Required, Material Available)
      // are unbilled and do NOT generate receivable dues yet (outstanding = 0).
      // Only post-invoice stages (Invoice, Payment, Dispatch, Delivery, Delivered, Closed)
      // without an Invoice row fallback to checking payments against Order ID.
      const postInvoiceStages = ['invoice', 'payment', 'dispatch', 'delivery', 'delivered', 'closed'];
      if (postInvoiceStages.includes(st.toLowerCase())) {
        totalBilled = orderVal;
        totalPaid = verifiedPaymentsMap.get(`ord:${oid}`) || 0;
        outstanding = Math.max(0, totalBilled - totalPaid);
      } else {
        totalBilled = 0;
        totalPaid = 0;
        outstanding = 0;
      }
    }

    const orderSummary = {
      orderId: oid,
      orderDate,
      orderValue: totalBilled > 0 ? totalBilled : orderVal,
      paidAmount: totalPaid,
      outstandingAmount: Math.round(outstanding * 100) / 100,
      orderStatus: st,
      customerId: cid,
      customerName: cname,
    };

    for (const key of ckeys) {
      if (!customerOrdersMap.has(key)) {
        customerOrdersMap.set(key, []);
      }
      const existing = customerOrdersMap.get(key);
      if (!existing.some((o) => o.orderId === oid)) {
        existing.push(orderSummary);
      }
    }
  }

  return function getCustomerOutstanding(currentOrderId, customerId, customerName) {
    const ckeys = getCustomerKeys(customerId, customerName);
    let customerOrders = [];

    for (const key of ckeys) {
      if (customerOrdersMap.has(key)) {
        customerOrders = customerOrdersMap.get(key);
        break;
      }
    }

    if (customerOrders.length === 0) {
      return {
        status: 'NEW_CUSTOMER',
        label: 'New Customer',
        totalOutstanding: 0,
        unpaidCount: 0,
        previousOrdersCount: 0,
        orders: [],
      };
    }

    // Exclude current order itself
    const previousOrders = customerOrders.filter((o) => o.orderId !== currentOrderId);

    if (previousOrders.length === 0) {
      return {
        status: 'NEW_CUSTOMER',
        label: 'New Customer',
        totalOutstanding: 0,
        unpaidCount: 0,
        previousOrdersCount: 0,
        orders: [],
      };
    }

    const unpaidOrders = previousOrders.filter((o) => o.outstandingAmount > 0.01);
    const totalOutstanding = Math.round(
      unpaidOrders.reduce((sum, o) => sum + o.outstandingAmount, 0) * 100
    ) / 100;

    if (unpaidOrders.length === 0 || totalOutstanding < 0.01) {
      return {
        status: 'PAYMENT_CLEAR',
        label: 'Payment Clear',
        totalOutstanding: 0,
        unpaidCount: 0,
        previousOrdersCount: previousOrders.length,
        orders: [],
      };
    }

    return {
      status: 'PENDING',
      label: `₹${totalOutstanding.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Pending`,
      totalOutstanding,
      unpaidCount: unpaidOrders.length,
      previousOrdersCount: previousOrders.length,
      orders: unpaidOrders,
    };
  };
}

/**
 * Reads all orders from the "Orders" tab, newest first by Order Date.
 * Rows without an Order ID are ignored (they are not real records).
 *
 * For orders with a blank/zero Order Value, the value is calculated from
 * Order_Items (sum of Basic Amount) and persisted back to the sheet so
 * future reads are efficient.
 */
export async function getOrders({ status } = {}) {
  const { list, totalShortFor } = await queryOrders({ status });
  return list.map((row) => {
    const order = serializeOrder(row);
    const totalShort = totalShortFor(row);
    return { ...order, totalShort, hasShortage: totalShort > 0 };
  });
}

const isPreInvoiceStatus = (st) => ['available', 'processing', 'material required', 'material available', 'order to company', 'won', 'new', 'mr'].includes(st);
const hasManagedRemainder = (row, items = []) => !!row['Fulfillment Mode'] && !['Delivered', 'Cancelled', 'Closed'].includes(row['Order Status']) && items.some(i => parseNumberOrZero(i['Ordered Qty']) > parseNumberOrZero(i['Invoiced Qty']));
const isDownstreamStatus = (st) => ['accounts', 'invoice', 'payment', 'dispatch', 'delivery', 'partially delivered', 'delivered', 'closed'].includes(st);

export async function getOrdersPage({ status, search, customer, salesPerson, division, orderStatus, statusCard, timeliness, paymentStatus, priority, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const [queryResult, allOrdersRows, customerRows, invoiceRows, invoiceItemRows, paymentRows, dispatchRows, dispatchItemRows, deliveryRows, deliveryItemRows, itemSums, mrRows] = await Promise.all([
    queryOrders({ status: 'any' }),
    getRows(SHEET_NAMES.ORDERS).catch(() => []),
    getRows(SHEET_NAMES.CUSTOMERS).catch(() => []),
    getRows(SHEET_NAMES.INVOICES).catch(() => []),
    getRows(SHEET_NAMES.INVOICE_ITEMS).catch(() => []),
    getRows(SHEET_NAMES.PAYMENTS).catch(() => []),
    getRows(SHEET_NAMES.DISPATCH).catch(() => []),
    getRows(SHEET_NAMES.DISPATCH_ITEMS).catch(() => []),
    getRows(SHEET_NAMES.DELIVERY).catch(() => []),
    getRows(SHEET_NAMES.DELIVERY_ITEMS).catch(() => []),
    getAllOrderItemsGrouped().catch(() => new Map()),
    getRows(SHEET_NAMES.MATERIAL_REQUESTS).catch(() => []),
  ]);

  const customerExpectedByQuote = new Map();
  const customerExpectedByOrderNo = new Map();
  const customerExpectedById = new Map();
  const customerExpectedByName = new Map();
  for (const crow of customerRows || []) {
    const expIso = normalizeExcelDate(extractExpectedDeliveryDateRaw(crow));
    if (!expIso) continue;
    const qNo = parseText(crow['Quotation No']).toLowerCase();
    const oNo = parseText(crow['Order Number']).toLowerCase();
    const cId = parseText(crow['Customer ID']).toLowerCase();
    const cName = parseText(crow['Customer Name']).toLowerCase();
    if (qNo && !customerExpectedByQuote.has(qNo)) customerExpectedByQuote.set(qNo, expIso);
    if (oNo && !customerExpectedByOrderNo.has(oNo)) customerExpectedByOrderNo.set(oNo, expIso);
    if (cId && !customerExpectedById.has(cId)) customerExpectedById.set(cId, expIso);
    if (cName && !customerExpectedByName.has(cName)) customerExpectedByName.set(cName, expIso);
  }
  const getCustomerExpectedDate = (orderRow) => {
    const qNo = parseText(orderRow['Quotation No']).toLowerCase();
    const oNo = parseText(orderRow['Order Number']).toLowerCase();
    const cId = parseText(orderRow['Customer ID']).toLowerCase();
    const cName = parseText(orderRow['Customer Name']).toLowerCase();
    return (
      (qNo && customerExpectedByQuote.get(qNo)) ||
      (oNo && customerExpectedByOrderNo.get(oNo)) ||
      (cId && customerExpectedById.get(cId)) ||
      (cName && customerExpectedByName.get(cName)) ||
      ''
    );
  };

  const groupRowsByKey = (rows, key) => {
    const map = new Map();
    for (const r of rows || []) {
      const k = parseText(r[key]);
      if (!k) continue;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    }
    return map;
  };
  const invByOrder = groupRowsByKey(invoiceRows, 'Order ID');
  const invItemsByInv = groupRowsByKey(invoiceItemRows, 'Invoice ID');
  const payByOrder = groupRowsByKey(paymentRows, 'Order ID');
  const dispByOrder = groupRowsByKey(dispatchRows, 'Order ID');
  const dispItemsByDisp = groupRowsByKey(dispatchItemRows, 'Dispatch ID');
  const delByOrder = groupRowsByKey(deliveryRows, 'Order ID');
  const delItemsByDel = groupRowsByKey(deliveryItemRows, 'Delivery ID');

  const fulfillmentDetailCache = new Map();
  const getFulfillmentDetail = (row) => {
    const oid = parseText(row['Order ID']);
    if (fulfillmentDetailCache.has(oid)) return fulfillmentDetailCache.get(oid);
    const oInvoices = invByOrder.get(oid) || [];
    const oInvoiceItems = oInvoices.flatMap((inv) => invItemsByInv.get(parseText(inv['Invoice ID'])) || []);
    const oDispatches = dispByOrder.get(oid) || [];
    const oDispatchItems = oDispatches.flatMap((d) => dispItemsByDisp.get(parseText(d['Dispatch ID'])) || []);
    const oDeliveries = delByOrder.get(oid) || [];
    const oDeliveryItems = oDeliveries.flatMap((d) => delItemsByDel.get(parseText(d['Delivery ID'])) || []);
    const detail = computeOrderFulfillmentDetail({
      order: row,
      items: itemSums.get(oid)?.items || [],
      invoices: oInvoices,
      invoiceItems: oInvoiceItems,
      payments: payByOrder.get(oid) || [],
      dispatches: oDispatches,
      dispatchItems: oDispatchItems,
      deliveries: oDeliveries,
      deliveryItems: oDeliveryItems,
    });
    const orderExp = normalizeExcelDate(row['Expected Delivery Date']) || '';
    const customerExp = getCustomerExpectedDate(row);
    const mrRow = mrMap.get(oid)?.row;
    const mrEta = mrRow ? (normalizeExcelDate(mrRow['Estimated Time Arrival']) || '') : '';
    const mrReqBy = mrRow ? (normalizeExcelDate(mrRow['Required By Date']) || '') : '';
    const expectedDeliveryDate = customerExp || orderExp || mrEta || mrReqBy || '';
    const expectedDateSource = customerExp
      ? 'Customers Sheet'
      : orderExp
        ? 'Order'
        : mrEta
          ? 'MR ETA'
          : mrReqBy
            ? 'MR Required By'
            : '';
    const verifiedDates = oDeliveries
      .filter((d) => /^(verified|completed|delivered)$/i.test(parseText(d['Delivery Status'])))
      .map((d) => normalizeExcelDate(d['Delivery Date']) || '')
      .filter(Boolean)
      .sort();
    const actualDeliveryDate = verifiedDates.length ? verifiedDates[verifiedDates.length - 1] : '';
    detail.deliveryTimeliness = computeDeliveryTimeliness({
      orderStatus: parseText(row['Order Status']),
      expectedDeliveryDate,
      actualDeliveryDate,
      totalOrderedQty: detail.totalOrderedQty,
      totalDeliveredQty: detail.totalDeliveredQty,
      expectedDateSource,
    });
    fulfillmentDetailCache.set(oid, detail);
    return detail;
  };
  const { list: allOrdersList, totalShortFor } = queryResult;
  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);

  const mrMap = new Map();
  if (mrRows && Array.isArray(mrRows)) {
    for (const mrRow of mrRows) {
      const mrOrderId = parseText(mrRow['Order ID']);
      const mrId = parseText(mrRow['Material Request ID']);
      const mrStatus = parseText(mrRow['Status']);
      if (mrOrderId && mrId && mrStatus.toLowerCase() !== 'cancelled') {
        mrMap.set(mrOrderId, { mrId, status: mrStatus, row: mrRow });
      }
    }
  }

  const engine = await getFinancialSummaryEngine({
    ordersRows: allOrdersRows,
    invoiceRows,
    paymentRows,
  });

  const getCustomerOutstanding = await buildCustomerOutstandingCalculator({
    ordersRows: allOrdersRows,
    invoiceRows,
    paymentRows,
  });

  const getAccountsStatus = (row) => {
    try {
      const rec = row['Accounts Record'] ? JSON.parse(row['Accounts Record']) : null;
      return parseText(rec?.status).toLowerCase();
    } catch {
      return '';
    }
  };

  const matchesOrderStatusFilter = (row, wantedStatus) => {
    const wanted = parseText(wantedStatus).trim().toLowerCase();
    if (!wanted || wanted === 'all' || wanted === 'all status') return true;
    const st = parseText(row['Order Status']).trim().toLowerCase();
    const accSt = getAccountsStatus(row);
    if (wanted === 'available' || wanted === 'material available') {
      return ['available', 'material available', 'processing', 'won', 'new'].includes(st);
    }
    if (wanted === 'approved') {
      return ['approved', 'available', 'material available', 'processing', 'won'].includes(st) || (st !== 'cancelled' && accSt === 'approved');
    }
    if (wanted === 'on hold') {
      return st === 'on hold' || (st !== 'cancelled' && accSt === 'on hold');
    }
    return st === wanted;
  };

  const matchesPaymentStatusFilter = (row, fin, wantedPayment) => {
    const wanted = parseText(wantedPayment).trim().toLowerCase();
    if (!wanted || wanted === 'all' || wanted === 'all payment status') return true;
    const st = parseText(row['Order Status']).trim().toLowerCase();
    if (st === 'cancelled') return false;
    const totalAmt = Number(fin?.totalAmount ?? fin?.totalInvoicedAmount ?? 0);
    const outstanding = Number(fin?.outstandingAmount ?? 0);
    const finStatus = parseText(fin?.status).toUpperCase();
    if (wanted === 'fully paid' || wanted === 'paid') {
      return finStatus === 'PAID' || (totalAmt > 0 && outstanding <= 0);
    }
    if (wanted === 'partially paid' || wanted === 'partial') {
      return finStatus === 'PARTIAL';
    }
    if (wanted === 'unpaid') {
      return finStatus === 'UNPAID' && outstanding > 0;
    }
    if (wanted === 'pending' || wanted === 'pending / unpaid' || wanted === 'pending/unpaid') {
      return (finStatus === 'UNPAID' || finStatus === 'PARTIAL') && outstanding > 0;
    }
    return true;
  };

  const matchesSearch = (row, rawSearch) => {
    const term = String(rawSearch || '').trim().toLowerCase();
    if (!term) return true;
    const tokens = term.split(/\s+/).filter(Boolean);
    const oid = parseText(row['Order ID']);
    const st = parseText(row['Order Status']).trim().toLowerCase();
    const fin = engine.getOrderFinancialSummary(oid);
    const fd = getFulfillmentDetail(row);
    const orderIso = normalizeExcelDate(row['Order Date']) || parseText(row['Order Date']);
    const orderDisplay = orderIso ? formatDisplayDate(orderIso) : '';
    const orderDisplaySlash = /^\d{4}-\d{2}-\d{2}$/.test(orderIso)
      ? `${orderIso.slice(8, 10)}/${orderIso.slice(5, 7)}/${orderIso.slice(0, 4)}`
      : '';
    const valNum = parseNumber(row['Total Order Amount']) || parseNumber(row['Order Value']) || 0;
    const valFormatted = valNum.toLocaleString('en-IN');
    const paymentKeywords = st === 'cancelled'
      ? 'cancelled'
      : fin.status === 'PAID' || (fin.totalAmount > 0 && (fin.outstandingAmount || 0) <= 0)
        ? 'fully paid paid clear verified'
        : fin.status === 'PARTIAL'
          ? `partially paid partial pending unpaid outstanding ${fin.outstandingAmount || 0}`
          : (fin.outstandingAmount || 0) > 0
            ? `unpaid pending outstanding ${fin.outstandingAmount || 0}`
            : 'unbilled';
    const transportText = (fd.dispatchBatches || [])
      .flatMap((b) => [b.deliveryMode, b.transportPayBy, b.lrNumber, b.vehicleNumber, b.dispatchAddress])
      .filter(Boolean)
      .join(' ');
    const displayStatus = ['processing', 'won', 'material available'].includes(st) ? `${st} available` : st;

    const searchable = [
      oid,
      parseText(row['Order Number']),
      parseText(row['Customer PO No']),
      parseText(row['Customer Name']),
      parseText(row['Customer ID']),
      parseText(row['Sales Person']),
      parseText(row['Quotation No']),
      parseText(row['Division']),
      parseText(row['Order Remark']),
      displayStatus,
      valNum,
      valFormatted,
      orderIso,
      orderDisplay,
      orderDisplaySlash,
      transportText,
      paymentKeywords,
    ]
      .join(' ')
      .toLowerCase();

    return tokens.every((tk) => searchable.includes(tk));
  };

  // Base filtering for non-status filters (search, customer, salesPerson, division, priority, dateRange)
  const baseNoStatus = allOrdersList.filter((row) => {
    if (search && !matchesSearch(row, search)) return false;

    if (customer) {
      const term = String(customer).trim().toLowerCase();
      if (term) {
        const name = String(parseText(row['Customer Name']) || '').toLowerCase();
        const id = String(parseText(row['Customer ID']) || '').toLowerCase();
        if (!name.includes(term) && !id.includes(term)) {
          return false;
        }
      }
    }

    if (salesPerson && parseText(row['Sales Person']) !== salesPerson) {
      return false;
    }

    if (division && parseText(row['Division']).trim().toLowerCase() !== String(division).trim().toLowerCase()) {
      return false;
    }

    if (priority && parseText(row['Priority']) !== priority) {
      return false;
    }

    if (!isDateInRange(row['Order Date'] || row['Created Date'], dateFrom, dateTo)) {
      return false;
    }

    return true;
  });

  const baseFiltered = orderStatus
    ? baseNoStatus.filter((row) => matchesOrderStatusFilter(row, orderStatus))
    : baseNoStatus;

  // Compute live counts across all stages
  const stageCounts = {
    'Active Orders': 0,
    'All Orders': baseFiltered.length,
    'All Orders (History)': 0,
    'Processing': 0,
    'Material Required': 0,
    'Material Available': 0,
    'Order to Company': 0,
    'Invoice': 0,
    'Payment': 0,
    'Dispatch': 0,
    'Delivery': 0,
    'Delivered': 0,
    'Cancelled': 0,
    'Closed': 0,
  };

  for (const row of baseFiltered) {
    const st = parseText(row['Order Status']).trim().toLowerCase();
    const shortQty = totalShortFor(row);

    if (st === 'order to company') {
      stageCounts['Order to Company']++;
    }

    if ((isPreInvoiceStatus(st) || shortQty > 0 || hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) && (!isDownstreamStatus(st) || hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) && st !== 'cancelled') {
      stageCounts['Active Orders']++;
    }

    if (st === 'delivered' || st === 'closed' || st === 'cancelled') {
      stageCounts['All Orders (History)']++;
    }

    if (st === 'processing' || st === 'new' || (st === 'won' && shortQty === 0)) {
      stageCounts['Processing']++;
    }

    if ((st === 'material required' || st === 'mr' || shortQty > 0) && st !== 'order to company' && (!isDownstreamStatus(st) || hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) && st !== 'cancelled') {
      stageCounts['Material Required']++;
    }

    if ((st === 'available' || st === 'material available' || st === 'processing' || st === 'won' || hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) && shortQty === 0) {
      stageCounts['Material Available']++;
    }

    if (st === 'accounts') stageCounts.Accounts = (stageCounts.Accounts || 0) + 1;
    if (st === 'invoice') stageCounts['Invoice']++;
    if (st === 'payment') stageCounts['Payment']++;
    if (st === 'dispatch') stageCounts['Dispatch']++;
    if (st === 'delivery') stageCounts['Delivery']++;
    if (st === 'delivered') stageCounts['Delivered']++;
    if (st === 'cancelled') stageCounts['Cancelled']++;
    if (st === 'closed') stageCounts['Closed']++;
  }

  const statusCardCounts = {
    currentInvoiceOrders: 0,
    pendingDispatch: 0,
  };
  const registerSummary = {
    total: baseNoStatus.length,
    approved: 0,
    onHold: 0,
    pending: 0,
    outstanding: 0,
  };
  const timelinessCounts = {
    early: 0,
    onTime: 0,
    late: 0,
    onTrack: 0,
    missing: 0,
  };
  const timelinessList = [];
  for (const row of baseNoStatus) {
    const oid = parseText(row['Order ID']);
    const fin = engine.getOrderFinancialSummary(oid);
    const st = parseText(row['Order Status']).trim().toLowerCase();
    if (matchesOrderStatusFilter(row, 'Approved')) registerSummary.approved += 1;
    if (matchesOrderStatusFilter(row, 'On Hold')) registerSummary.onHold += 1;
    if (matchesPaymentStatusFilter(row, fin, 'Pending / Unpaid')) registerSummary.pending += 1;
    if (st !== 'cancelled') registerSummary.outstanding += Number(fin?.outstandingAmount || 0);

    const fd = getFulfillmentDetail(row);
    if (fd.isCurrentInvoiceOrder) statusCardCounts.currentInvoiceOrders += 1;
    if (fd.isPendingDispatchOrder) statusCardCounts.pendingDispatch += 1;
    const cat = fd.deliveryTimeliness?.category;
    if (cat && timelinessCounts[cat] !== undefined) timelinessCounts[cat] += 1;
    if (fd.deliveryTimeliness) timelinessList.push(fd.deliveryTimeliness);
  }
  registerSummary.outstanding = Math.round((registerSummary.outstanding + Number.EPSILON) * 100) / 100;
  const onTimeDeliverySummary = computeOnTimeDeliverySummary(timelinessList);

  // Filter by requested status (Tab or explicit Order Status dropdown filter or statusCard or timeliness)
  let filtered = baseFiltered;
  if (timeliness === 'onTimeOrEarly') {
    filtered = baseNoStatus.filter((row) => {
      const cat = getFulfillmentDetail(row).deliveryTimeliness?.category;
      return cat === 'onTime' || cat === 'early';
    });
  } else if (timeliness) {
    filtered = baseNoStatus.filter((row) => getFulfillmentDetail(row).deliveryTimeliness?.category === timeliness);
  } else if (statusCard === 'currentInvoice') {
    filtered = baseNoStatus.filter((row) => getFulfillmentDetail(row).isCurrentInvoiceOrder);
  } else if (statusCard === 'pendingDispatch') {
    filtered = baseNoStatus.filter((row) => getFulfillmentDetail(row).isPendingDispatchOrder);
  } else if (status && !orderStatus) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'active orders' || wanted === 'orders') {
      // Active Orders workflow stage view: returns orders currently in pre-invoice stage
      filtered = baseFiltered.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return (isPreInvoiceStatus(st) || totalShortFor(row) > 0 || hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) && (!isDownstreamStatus(st) || hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) && st !== 'cancelled';
      });
    } else if (wanted === 'all orders (history)' || wanted === 'history' || wanted === 'archive' || wanted === 'all_archive') {
      filtered = baseFiltered.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return st === 'delivered' || st === 'closed' || st === 'cancelled';
      });
    } else if (wanted === 'all' || wanted === 'all orders' || wanted === 'any' || wanted === 'unfiltered') {
      // Permanent Master Register: Keep all orders across all lifecycle stages
    } else if (wanted === 'material required' || wanted === 'mr') {
      filtered = baseFiltered.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        if ((isDownstreamStatus(st) && !hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) || st === 'cancelled' || st === 'order to company') return false;
        const oid = parseText(row['Order ID']);
        const group = itemSums.get(oid);
        if (!group || !group.items) return totalShortFor(row) > 0;
        return group.items.some((i) => {
          const sh = parseNumberOrZero(i['Short Qty'] || i['short qty']);
          const itemSt = (parseText(i['Item Status']) || parseText(i['Order to Company Status']) || '').trim().toLowerCase();
          return sh > 0 && itemSt !== 'order to company' && itemSt !== 'arranged' && itemSt !== 'partially arranged';
        });
      });
    } else if (wanted === 'material available' || wanted === 'available') {
      filtered = baseFiltered.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        if ((isDownstreamStatus(st) && !hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) || st === 'cancelled' || st === 'order to company') return false;
        return (isPreInvoiceStatus(st) || totalShortFor(row) === 0) && totalShortFor(row) === 0;
      });
    } else if (wanted === 'order to company' || wanted === 'order_to_company' || wanted === 'ordertocompany') {
      filtered = baseFiltered.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return st === 'order to company';
      });
    } else if (wanted === 'processing') {
      filtered = baseFiltered.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        if ((isDownstreamStatus(st) && !hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) || st === 'cancelled' || st === 'order to company') return false;
        return (isPreInvoiceStatus(st) || totalShortFor(row) === 0) && totalShortFor(row) === 0;
      });
    } else {
      filtered = baseFiltered.filter((row) => parseText(row['Order Status']).trim().toLowerCase() === wanted);
    }
  } else if (!status && !orderStatus) {
    // Default Orders stage view: return orders currently in pre-invoice stage
    filtered = baseFiltered.filter((row) => {
      const st = parseText(row['Order Status']).trim().toLowerCase();
      return (isPreInvoiceStatus(st) || totalShortFor(row) > 0 || hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) && (!isDownstreamStatus(st) || hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) && st !== 'cancelled';
    });
  }

  // Apply paymentStatus filter BEFORE pagination so counts & pages are 100% accurate
  if (paymentStatus && parseText(paymentStatus).trim().toLowerCase() !== 'all payment status') {
    filtered = filtered.filter((row) => {
      const fin = engine.getOrderFinancialSummary(parseText(row['Order ID']));
      return matchesPaymentStatusFilter(row, fin, paymentStatus);
    });
  }

  const total = filtered.length;
  const safeLimit = Math.min(Math.max(Number.parseInt(limit ?? 20, 10) || 20, 1), 100);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(Math.max(Number.parseInt(page ?? 1, 10) || 1, 1), totalPages);
  const start = (safePage - 1) * safeLimit;

  const data = filtered.slice(start, start + safeLimit).map((row) => {
    const order = serializeOrder(row);
    const totalShort = totalShortFor(row);
    const oid = parseText(row['Order ID']);
    const cid = parseText(row['Customer ID']);
    const cname = parseText(row['Customer Name']);

    const financialSummary = engine.getOrderFinancialSummary(oid);
    const customerOutstandingSummary = engine.getCustomerOutstandingSummary(oid, cid, cname);

    const st = parseText(row['Order Status']).trim();
    const updatedDate = normalizeExcelDate(row['Updated Date']) || parseText(row['Updated Date']) || '';
    const orderDate = normalizeExcelDate(row['Order Date']) || parseText(row['Order Date']) || '';

    let deliveryCompletedDate = '';
    let cancellationDate = '';
    let cancellationReason = '';

    if (st === 'Delivered' || st === 'Closed') {
      deliveryCompletedDate = updatedDate || orderDate;
    } else if (st === 'Cancelled') {
      cancellationDate = updatedDate || orderDate;
      cancellationReason = parseText(row['Order Remark']) || 'Cancelled';
    }

    const orderItems = itemSums.get(oid)?.items || [];
    const totalItemsCount = orderItems.length;

    let totalRequiredQty = 0;
    let totalReservedQty = 0;
    let totalShortQty = 0;
    let shortItemsCount = 0;
    let pendingItemsCount = 0;
    let orderToCompanyItemsCount = 0;
    let invoicedItemsCount = 0;
    let dispatchedItemsCount = 0;
    let deliveredItemsCount = 0;
    let totalInvoicedQty = 0;
    let totalDispatchedQty = 0;
    let totalDeliveredQty = 0;
    let totalInTransitQty = 0;
    let totalAwaitingDispatchQty = 0;

    for (const item of orderItems) {
      const req = parseNumberOrZero(item['Required Qty'] || item['required qty']) || parseNumberOrZero(item['Ordered Qty'] || item['ordered qty']);
      const res = parseNumberOrZero(item['Reserved Qty'] || item['reserved qty']) || parseNumberOrZero(item['Available Qty'] || item['available qty']);
      const sh = parseNumberOrZero(item['Short Qty'] || item['short qty']);
      const inv = parseNumberOrZero(item['Invoiced Qty'] || item['invoiced qty']);
      const disp = parseNumberOrZero(item['Dispatched Qty'] || item['dispatched qty']);
      const del = parseNumberOrZero(item['Delivered Qty'] || item['delivered qty']);
      const ft = parseText(item['Fulfillment Type'] || item['fulfillment type']).trim().toLowerCase();
      const itemSt = (parseText(item['Item Status']) || parseText(item['Order to Company Status']) || '').trim().toLowerCase();

      totalRequiredQty += req;
      totalReservedQty += res;
      totalShortQty += sh;
      totalInvoicedQty += inv;
      totalDispatchedQty += disp;
      totalDeliveredQty += del;

      if (del > 0) {
        deliveredItemsCount++;
      }
      const inTransit = Math.max(0, disp - del);
      if (inTransit > 0) {
        dispatchedItemsCount++;
        totalInTransitQty += inTransit;
      }
      const awaitingDispatch = Math.max(0, inv - disp);
      if (awaitingDispatch > 0) {
        invoicedItemsCount++;
        totalAwaitingDispatchQty += awaitingDispatch;
      }

      if (sh > 0) {
        shortItemsCount++;
      }
      if (ft === 'pending' || ft === '') {
        pendingItemsCount++;
      }
      if (itemSt === 'order to company' || itemSt === 'arranged' || itemSt === 'partially arranged') {
        orderToCompanyItemsCount++;
      }
    }

    let approvalScope = null;
    try {
      approvalScope = order.accountsApprovalScope ? JSON.parse(order.accountsApprovalScope) : null;
    } catch {
      approvalScope = null;
    }
    const scopeItems = Array.isArray(approvalScope?.items) ? approvalScope.items : [];
    const scopeStatus = parseText(approvalScope?.status);
    const scopeMode = parseText(approvalScope?.mode);
    const scopeItemsCount = scopeItems.length;
    const scopeQty = scopeItems.reduce((sum, it) => sum + parseNumberOrZero(it?.qty), 0);
    const scopeTotal = parseNumberOrZero(approvalScope?.total);
    const hasActivePartialScope =
      scopeItemsCount > 0 &&
      ['Pending Verification', 'Approved', 'On Hold', 'Rejected'].includes(scopeStatus);
    const partialSummary = {
      isPartialMode: order.fulfillmentMode === 'Partial' || scopeMode === 'Partial',
      hasActiveScope: hasActivePartialScope,
      scopeStatus,
      scopeMode,
      scopeItemsCount,
      scopeQty,
      scopeTotal,
      invoicedItemsCount,
      dispatchedItemsCount,
      deliveredItemsCount,
      totalInvoicedQty,
      totalDispatchedQty,
      totalDeliveredQty,
      totalInTransitQty,
      totalAwaitingDispatchQty,
      hasActivity:
        hasActivePartialScope ||
        deliveredItemsCount > 0 ||
        dispatchedItemsCount > 0 ||
        invoicedItemsCount > 0,
    };

    const hasShortage = totalShortQty > 0 || shortItemsCount > 0;
    const hasOrderToCompanyItems = orderToCompanyItemsCount > 0;
    const linkedMr = mrMap.get(oid);
    const mrId = linkedMr?.mrId || '';

    const orderLifecycleLower = st.toLowerCase();
    let materialAvailabilityStatus = 'Available';
    let materialAvailabilityText = 'Available';
    let materialAvailabilityBadgeClass = 'bg-emerald-50 text-emerald-700 ring-emerald-200';

    if (orderLifecycleLower === 'order to company') {
      materialAvailabilityStatus = 'Order to Company';
      materialAvailabilityText = orderToCompanyItemsCount > 0
        ? `Order to Company (${orderToCompanyItemsCount} item${orderToCompanyItemsCount > 1 ? 's' : ''})`
        : 'Order to Company';
      materialAvailabilityBadgeClass = 'bg-amber-50 text-amber-800 ring-amber-200 border border-amber-300';
    } else if (orderLifecycleLower === 'available' && !hasShortage) {
      materialAvailabilityStatus = 'Available';
      materialAvailabilityText = 'Available';
      materialAvailabilityBadgeClass = 'bg-emerald-50 text-emerald-700 ring-emerald-200';
    } else if (hasShortage) {
      if (orderToCompanyItemsCount > 0) {
        materialAvailabilityStatus = 'Order to Company';
        materialAvailabilityText = `Order to Company (${orderToCompanyItemsCount} item${orderToCompanyItemsCount > 1 ? 's' : ''})`;
        materialAvailabilityBadgeClass = 'bg-amber-50 text-amber-800 ring-amber-200 border border-amber-300';
      } else {
        materialAvailabilityStatus = 'Material Required';
        materialAvailabilityText = `Material Required (${totalShortQty} Short)`;
        materialAvailabilityBadgeClass = 'bg-rose-50 text-rose-700 ring-rose-200';
      }
    } else if (pendingItemsCount > 0) {
      materialAvailabilityStatus = 'Pending Check';
      materialAvailabilityText = 'Pending Check';
      materialAvailabilityBadgeClass = 'bg-amber-50 text-amber-700 ring-amber-200';
    }

    return {
      ...order,
      mrId,
      totalShort: totalShortQty,
      hasShortage,
      totalItemsCount,
      shortItemsCount,
      pendingItemsCount,
      orderToCompanyItemsCount,
      hasOrderToCompanyItems,
      totalRequiredQty,
      totalReservedQty,
      totalShortQty,
      partialSummary,
      fulfillmentDetail: getFulfillmentDetail(row),
      materialAvailabilityText,
      materialAvailabilityBadgeClass,
      materialAvailabilityStatus,
      deliveryCompletedDate,
      cancellationDate,
      cancellationReason,
      previousOutstanding: customerOutstandingSummary,
      financialSummary,
      customerOutstandingSummary,
    };
  });

  // Extract filter options from the list
  const customers = [...new Set(allOrdersList.map((row) => parseText(row['Customer Name'])).filter(Boolean))].sort();
  const divisions = [...new Set(allOrdersList.map((row) => parseText(row['Division'])).filter(Boolean))].sort();
  const salesPersons = [...new Set(allOrdersList.map((row) => parseText(row['Sales Person'])).filter(Boolean))].sort();
  const priorities = [...new Set(allOrdersList.map((row) => parseText(row['Priority'])).filter(Boolean))].sort();

  const totalOrdersCount = filtered.length;
  const shortageCount = filtered.filter((r) => totalShortFor(r) > 0).length;
  const activeOrdersCount = filtered.filter((r) => !isTerminal(parseText(r['Order Status']))).length;

  const deliveredCount = filtered.filter((r) =>
    ['delivered', 'closed', 'completed'].includes(parseText(r['Order Status']).trim().toLowerCase())
  ).length;

  const cancelledCount = filtered.filter((r) =>
    parseText(r['Order Status']).trim().toLowerCase() === 'cancelled'
  ).length;

  const totalOrdersValue = filtered.reduce((sum, r) =>
    sum + (parseNumber(r['Total Order Amount']) || parseNumber(r['Order Value']) || 0), 0
  );

  return {
    data,
    total,
    stageCounts,
    registerSummary,
    statusCardCounts,
    timelinessCounts,
    onTimeDeliverySummary,
    summary: {
      totalCount: totalOrdersCount,
      activeCount: activeOrdersCount,
      shortageCount,
      deliveredCount,
      cancelledCount,
      totalArchivedValue: totalOrdersValue,
      totalValue: totalOrdersValue,
    },
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages,
      hasNextPage: safePage < totalPages,
      hasPreviousPage: safePage > 1,
    },
    filterOptions: {
      customers,
      divisions,
      salesPersons,
      priorities,
    },
  };
}

async function queryOrders({ status } = {}) {
  // Independent reads: Orders and Order_Items are separate sheets and neither
  // result is needed to issue the other read.
  const [rows, itemSums] = await Promise.all([
    getRows(SHEET_NAMES.ORDERS),
    getAllOrderItemsGrouped(),
  ]);
  let list = rows.filter((r) => String(r['Order ID'] || '').trim() !== '');

  // itemSums (Order_Items) is used for value back-fill AND shortage totals
  // (totalShort drives the Material Required filter on /orders).
  const totalShortFor = (row) => {
    const data = itemSums.get(parseText(row['Order ID']));
    if (!data) return 0;
    let total = 0;
    for (const item of data.items) total += parseNumberOrZero(item['Short Qty']);
    return total;
  };

  if (status) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'active orders' || wanted === 'orders') {
      list = list.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        const isDownstream = ['accounts', 'invoice', 'payment', 'dispatch', 'delivery', 'partially delivered', 'delivered', 'closed'].includes(st);
        if ((isDownstream && !hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) || st === 'cancelled') return false;
        return true;
      });
    } else if (wanted === 'all' || wanted === 'all orders' || wanted === 'any' || wanted === 'unfiltered') {
      // Return all orders without status filtering
    } else if (wanted === 'history' || wanted === 'archive' || wanted === 'all_archive' || wanted === 'all-orders' || wanted === 'all_orders') {
      list = list.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return st === 'delivered' || st === 'closed' || st === 'cancelled';
      });
    } else if (wanted === 'material required' || wanted === 'mr') {
      list = list.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return st !== 'order to company' && totalShortFor(row) > 0 &&
          !['delivered', 'closed', 'cancelled', 'accounts', 'invoice', 'payment', 'dispatch', 'delivery', 'partially delivered'].includes(st);
      });
    } else if (wanted === 'order to company' || wanted === 'order_to_company' || wanted === 'ordertocompany') {
      list = list.filter((row) => parseText(row['Order Status']).trim().toLowerCase() === 'order to company');
    } else if (wanted === 'material available' || wanted === 'available' || wanted === 'ready') {
      list = list.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return st !== 'order to company' && (isPreInvoiceStatus(st) || totalShortFor(row) === 0) && totalShortFor(row) === 0 &&
          !['delivered', 'closed', 'cancelled', 'accounts', 'invoice', 'payment', 'dispatch', 'delivery', 'partially delivered'].includes(st);
      });
    } else if (wanted === 'processing') {
      list = list.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return st !== 'order to company' && (isPreInvoiceStatus(st) || totalShortFor(row) === 0) && totalShortFor(row) === 0 &&
          !['delivered', 'closed', 'cancelled', 'accounts', 'invoice', 'payment', 'dispatch', 'delivery', 'partially delivered'].includes(st);
      });
    } else if (wanted === 'completed') {
      list = list.filter((row) => {
        const st = parseText(row['Order Status']).trim().toLowerCase();
        return st === 'delivered' || st === 'closed' || st === 'completed';
      });
    } else {
      list = list.filter((row) => parseText(row['Order Status']).trim().toLowerCase() === wanted);
    }
  } else {
    // Default active view: return active processing and material required orders
    list = list.filter((row) => {
      const st = parseText(row['Order Status']).trim().toLowerCase();
      const isDownstream = ['accounts', 'invoice', 'payment', 'dispatch', 'delivery', 'partially delivered', 'delivered', 'closed'].includes(st);
      if ((isDownstream && !hasManagedRemainder(row, itemSums.get(parseText(row['Order ID']))?.items)) || st === 'cancelled') return false;
      return true;
    });
  }

  list.sort((a, b) => {
    const dateCmp = String(b['Order Date'] || '').localeCompare(String(a['Order Date'] || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b['Created Date'] || '').localeCompare(String(a['Created Date'] || ''));
  });

  // Orders with a missing/zero Order Value are computed from their items and
  // patched IN MEMORY so this (read) path still returns correct totals —
  // but it NEVER writes to the sheet. GET requests must stay read-only: the
  // persistence/repair of these values happens explicitly in the controlled
  // sync flow via repairOrderValues() (POST /api/orders/sync).
  const ordersNeedingValue = list.filter((r) => {
    const existing = parseNumber(r['Order Value']) || parseNumber(r['Total Order Amount']);
    return existing === null || existing === 0;
  });

  for (const row of ordersNeedingValue) {
    const oid = parseText(row['Order ID']);
    const data = itemSums.get(oid);
    if (!data) continue;

    const computedBasic = data.sumBasic > 0 ? data.sumBasic : data.sumTotal;
    const computedTotal = data.sumTotal > 0 ? data.sumTotal : data.sumBasic;
    if (computedBasic <= 0 && computedTotal <= 0) continue;

    // Patch the in-memory row so serializeOrder sees the calculated value.
    row['Order Value'] = computedBasic;
    row['GST Amount'] = data.sumGst;
    row['Total Order Amount'] = computedTotal;
  }

  return { list, totalShortFor };
}

/**
 * Repairs (back-fills) Order Value / GST Amount / Total Order Amount for
 * orders whose Order Value is missing or zero, calculating them from that
 * order's Order_Items exactly like the historical read-path back-fill did
 * (sum of Basic Amount / GST Amount / Total Amount — no invented values).
 *
 * This is an explicit maintenance operation, invoked from the controlled
 * synchronization flow (POST /api/orders/sync) — never from a GET path.
 * All rows are verified by Order ID and applied in ONE batched write.
 * Best-effort by design: a repair failure must never fail the sync itself.
 */
export async function repairOrderValues() {
  // Phase 1: Repair Order_Items records where Basic Amount / Total Amount is 0 or missing,
  // but valid pricing (effectivePrice > 0) and qty > 0 exist.
  const itemRows = await getRows(SHEET_NAMES.ORDER_ITEMS);
  const itemTargets = [];

  for (const itemRow of itemRows) {
    const orderItemId = parseText(itemRow['Order Item ID']);
    if (!orderItemId) continue;

    const qty = parseNumberOrZero(itemRow['Ordered Qty']) || parseNumberOrZero(itemRow['Required Qty']);
    const unitPrice = parseNumberOrZero(itemRow['Unit Price']);
    const otherRate = parseNumberOrZero(itemRow['Other Rate']);
    const effectivePrice = resolveEffectivePrice(unitPrice, otherRate);
    const discount = parseNumberOrZero(itemRow['Discount']);
    const gstRate = parseNumberOrZero(itemRow['GST Rate']);

    const currentBasic = parseNumber(itemRow['Basic Amount']);
    const currentTotal = parseNumber(itemRow['Total Amount']);

    if ((currentBasic === null || currentBasic <= 0 || currentTotal === null || currentTotal <= 0) && qty > 0 && effectivePrice > 0) {
      const expectedBasic = Math.max(0, qty * effectivePrice - discount);
      let expectedGst = parseNumberOrZero(itemRow['GST Amount']);
      if (expectedBasic <= 0) {
        expectedGst = 0;
      } else if (expectedGst <= 0 && gstRate > 0) {
        expectedGst = (expectedBasic * gstRate) / 100;
      }
      const expectedTotal = expectedBasic + expectedGst;

      if (currentBasic !== expectedBasic || currentTotal !== expectedTotal) {
        itemTargets.push({
          rowIndex: itemRow.__rowIndex,
          expectedId: orderItemId,
          values: {
            'Basic Amount': expectedBasic,
            'GST Amount': expectedGst,
            'Total Amount': expectedTotal,
          },
        });
      }
    }
  }

  let itemRowsRepaired = 0;
  if (itemTargets.length > 0) {
    await updateRows(SHEET_NAMES.ORDER_ITEMS, itemTargets, { expectedIdColumn: 'Order Item ID' });
    itemRowsRepaired = itemTargets.length;
  }

  // Phase 2: Re-read Order_Items and Orders to calculate correct order sums and repair Orders
  const [orderRows, itemSums] = await Promise.all([
    getRows(SHEET_NAMES.ORDERS),
    getAllOrderItemsGrouped(),
  ]);

  const orderTargets = [];
  const repairedDetails = [];

  for (const row of orderRows) {
    const orderId = parseText(row['Order ID']);
    if (!orderId) continue;

    const existingVal = parseNumber(row['Order Value']);
    const existingTotal = parseNumber(row['Total Order Amount']);

    const data = itemSums.get(orderId);
    if (!data) continue;

    const computedBasic = data.sumBasic > 0 ? data.sumBasic : data.sumTotal;
    const computedTotal = data.sumTotal > 0 ? data.sumTotal : data.sumBasic;
    const computedGst = data.sumGst;

    const needsRepair = (existingVal === null || existingVal <= 0 || existingTotal === null || existingTotal <= 0 || Math.abs(computedBasic - existingVal) > 1) && (computedBasic > 0 || computedTotal > 0);

    if (needsRepair) {
      orderTargets.push({
        rowIndex: row.__rowIndex,
        expectedId: orderId,
        values: {
          'Order Value': computedBasic,
          'GST Amount': computedGst,
          'Total Order Amount': computedTotal,
        },
      });

      repairedDetails.push({
        orderId,
        quotationNo: parseText(row['Quotation No']),
        customerName: parseText(row['Customer Name']),
        oldOrderValue: existingVal ?? 0,
        oldTotalOrderAmount: existingTotal ?? 0,
        newOrderValue: computedBasic,
        newGstAmount: computedGst,
        newTotalOrderAmount: computedTotal,
      });
    }
  }

  let ordersRepaired = 0;
  if (orderTargets.length > 0) {
    await updateRows(SHEET_NAMES.ORDERS, orderTargets, { expectedIdColumn: 'Order ID' });
    ordersRepaired = orderTargets.length;
  }

  return {
    repaired: ordersRepaired,
    ordersRepaired,
    itemRowsRepaired,
    repairedDetails,
  };
}

export function serializeOrder(row) {
  const orderNumber = parseText(row['Order Number']) || parseText(row['Customer PO No']) || parseText(row['Order ID']) || '';
  const rawOrderVal = parseNumber(row['Order Value']);
  const rawTotalVal = parseNumber(row['Total Order Amount']);
  const orderValue = (rawOrderVal !== null && rawOrderVal > 0)
    ? rawOrderVal
    : (rawTotalVal !== null && rawTotalVal > 0)
      ? rawTotalVal
      : (rawOrderVal !== null ? rawOrderVal : rawTotalVal);

  const totalOrderAmount = (rawTotalVal !== null && rawTotalVal > 0)
    ? rawTotalVal
    : (rawOrderVal !== null && rawOrderVal > 0)
      ? rawOrderVal
      : (rawTotalVal !== null ? rawTotalVal : rawOrderVal);

  return {
    fulfillmentMode: parseText(row['Fulfillment Mode']),
    fulfillmentStatus: parseText(row['Fulfillment Status']),
    accountsApprovalScope: parseText(row['Accounts Approval Scope']),
    orderId: parseText(row['Order ID']),
    quotationNo: parseText(row['Quotation No']),
    orderNumber,
    customerId: parseText(row['Customer ID']),
    customerName: parseText(row['Customer Name']),
    orderDate: normalizeExcelDate(row['Order Date']) || parseText(row['Order Date']) || '',
    orderReceivedDate: normalizeExcelDate(row['Order Received Date']) || parseText(row['Order Received Date']) || '',
    customerPoNo: parseText(row['Customer PO No']),
    customerPoDate: normalizeExcelDate(row['Customer PO Date']) || parseText(row['Customer PO Date']) || '',
    salesPerson: parseText(row['Sales Person']),
    division: parseText(row['Division']),
    sourceOfEnquiry: parseText(row['Source Of Enquiry']),
    paymentTerms: parseText(row['Payment Terms']),
    termsOfDelivery: parseText(row['Terms Of Delivery']),
    orderValue,
    gstAmount: parseNumber(row['GST Amount']),
    totalOrderAmount,
    accounts: JSON.parse(row['Accounts Record'] || 'null'),
    orderStatus: normalizeLifecycle(parseText(row['Order Status'])),
    // Derived from the master status — never read as a second vocabulary.
    currentStage: stageForStatus(parseText(row['Order Status'])),
    priority: parseText(row['Priority']),
    expectedDeliveryDate: normalizeExcelDate(row['Expected Delivery Date']) || parseText(row['Expected Delivery Date']) || '',
    orderRemark: parseText(row['Order Remark']),
    createdBy: parseText(row['Created By']),
    createdDate: parseText(row['Created Date']),
    updatedBy: parseText(row['Updated By']),
    updatedDate: normalizeExcelDate(row['Updated Date']) || parseText(row['Updated Date']) || '',
    previousStatus: parseText(row['Previous Status']),
    reconciledAt: parseText(row['Reconciled At']),
    reconciledBy: parseText(row['Reconciled By']),
  };
}

/**
 * The Customers -> Orders pipeline:
 *   1. Read all Customers rows whose Order Status = "Won".
 *   2. Group those rows by (Quotation No + Order Number) — a won customer order
 *      spans multiple line rows, so the group becomes one Order.
 *   3. Skip groups that already exist in the "Orders" tab (idempotent, no
 *      duplicate Orders/Order_Items are ever created).
 *   4. Create one Orders record per new group and one Order_Items record per
 *      line, mapping fields strictly by header name (never column index).
 * Fields without a Customers source get safe defaults; no data is invented.
 *
 * Returns { ordersCreated, itemsCreated, skipped, orderIds, errors }.
 */
export async function syncWonCustomerOrders() {
  const run = syncQueue.then(() => doSyncWonCustomerOrders());
  syncQueue = run.catch(() => {});
  return run;
}

async function doSyncWonCustomerOrders() {
  const result = await runWonCustomerSync();

  // Explicit maintenance step of the controlled sync flow (best-effort):
  // back-fill missing Order Values computed from Order_Items — the same
  // calculation the historical read-path back-fill persisted, now reachable
  // only through this explicit action (never from a GET request). A repair
  // failure must never fail the sync itself.
  try {
    const repair = await repairOrderValues();
    result.valuesRepaired = repair.repaired;
  } catch (err) {
    console.warn('[orders] Order Value repair failed:', err.message);
    result.valuesRepaired = 0;
  }

  return result;
}

async function runWonCustomerSync() {
  const customers = await readSheet(SHEET_NAMES.CUSTOMERS, { forceRefresh: true });
  const cIdx = customers.headerIndex;

  const c = (rowArray, base) => cell(rowArray, columnFor(cIdx, base));

  // 1. Collect won customer rows and group them by Quotation No + Order Number.
  const groups = new Map();
  for (const row of customers.dataRows) {
    const statusValue = c(row, 'order status');
    if (parseText(statusValue).toLowerCase() !== 'won') continue;

    const quotationNo = parseText(c(row, 'quotation no'));
    const orderNumber = parseText(c(row, 'order number'));
    if (!quotationNo && !orderNumber) continue; // cannot identify the order

    const key = orderKey(quotationNo, orderNumber);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        quotationNo,
        orderNumber,
        customerName: parseText(c(row, 'customer name')),
        orderReceivedDate: normalizeExcelDate(c(row, 'order received date')),
        salesPerson: parseText(c(row, 'quotation followup by')) || parseText(c(row, 'sales person')),
        division: parseText(c(row, 'division')),
        sourceOfEnquiry: parseText(c(row, 'source of enquiry')),
        paymentTerms: parseText(c(row, 'payment terms')),
        termsOfDelivery: parseText(c(row, 'terms of delivery')),
        items: [],
      });
    }
    groups.get(key).items.push(row);
  }

  if (groups.size === 0) {
    return { ordersCreated: 0, itemsCreated: 0, skipped: 0, orderIds: [], errors: [] };
  }

  // 2. Load existing Orders (fresh read) so duplicates are never re-created.
  let existingOrderIds = [];
  const existingKeys = new Set();
  try {
    const { dataRows, headerIndex } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });
    const quCol = columnFor(headerIndex, 'quotation no');
    const onCol = columnFor(headerIndex, 'order number');
    const idCol = columnFor(headerIndex, 'order id');
    for (const row of dataRows) {
      existingKeys.add(orderKey(cell(row, quCol), cell(row, onCol)));
      const id = idCol ? parseText(row[idCol.colIndex]) : '';
      if (id) existingOrderIds.push(id);
    }
  } catch (err) {
    // A missing/empty Orders tab means "nothing exists yet" — appends will
    // surface a concrete error if the tab truly has no header row to write to.
    console.warn('[orders] Could not read existing Orders for duplicate check:', err.message);
  }

  let skipped = 0;
  const newGroups = [];
  for (const group of groups.values()) {
    if (existingKeys.has(group.key)) {
      skipped += 1;
      continue;
    }
    newGroups.push(group);
  }

  if (newGroups.length === 0) {
    return { ordersCreated: 0, itemsCreated: 0, skipped, orderIds: [], errors: [] };
  }

  // 3. Load existing Order_Item IDs so generated item IDs never collide.
  let existingItemIds = [];
  try {
    const { dataRows, headerIndex } = await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });
    const idCol = columnFor(headerIndex, 'order item id');
    for (const row of dataRows) {
      const id = idCol ? parseText(row[idCol.colIndex]) : '';
      if (id) existingItemIds.push(id);
    }
  } catch (err) {
    console.warn('[orders] Could not read existing Order_Items for ID generation:', err.message);
  }

  // 4. Build the new Orders + Order_Items records.
  const orderIdsGenerated = [...existingOrderIds];
  const itemIdsGenerated = [...existingItemIds];

  const orderRows = [];
  const itemRows = [];
  const createdOrderIds = [];
  const errors = [];
  const today = todaySheetDate();

  for (const group of newGroups) {
    const orderId = await generateId(SHEET_NAMES.ORDERS, orderIdsGenerated);
    orderIdsGenerated.push(orderId);

    let orderValue = 0;
    let gstAmount = 0;
    let totalAmount = 0;

    // Deduplicate items by Part No within this group — merge quantities
    const seenParts = new Map();

    for (const line of group.items) {
      const unitPrice = numOrBlank(c(line, 'unit price'));
      const otherRate = numOrBlank(c(line, 'other rate'));
      const effectivePrice = resolveEffectivePrice(unitPrice, otherRate);
      const orderedQty = numOrBlank(c(line, 'quantity'));
      const productQuantity = orderedQty === '' ? 0 : orderedQty;
      const discount = parseNumberOrZero(c(line, 'disc.'));
      const gstRate = parseNumberOrZero(c(line, 'gst rate'));

      let lineBasic = parseNumberOrZero(c(line, 'sub amount')) || parseNumberOrZero(c(line, 'basic total amount'));
      if (lineBasic <= 0 && productQuantity > 0 && effectivePrice > 0) {
        lineBasic = Math.max(0, productQuantity * effectivePrice - discount);
      }

      let lineGst = parseNumberOrZero(c(line, 'gst amount'));
      if (lineGst <= 0 && lineBasic > 0 && gstRate > 0) {
        lineGst = (lineBasic * gstRate) / 100;
      }

      let lineTotal = parseNumberOrZero(c(line, 'total amount'));
      if (lineTotal <= 0) {
        lineTotal = lineBasic + lineGst;
      }

      const partNo = parseText(c(line, 'part number'));
      const partKey = partNo.trim().toLowerCase();

      if (partKey && seenParts.has(partKey)) {
        // Merge: add quantity to existing item
        const existing = seenParts.get(partKey);
        existing._mergedQty += productQuantity;
        existing._mergedBasic += lineBasic;
        existing._mergedGst += lineGst;
        existing._mergedTotal += lineTotal;
        continue;
      }

      const itemId = await generateId(SHEET_NAMES.ORDER_ITEMS, itemIdsGenerated);
      itemIdsGenerated.push(itemId);

      const itemRow = {
        'Order Item ID': itemId,
        'Order ID': orderId,
        'Customer ID': '',
        'Part No': partNo,
        'Description': parseText(c(line, 'part descriptions')),
        'HSN Code': parseText(c(line, 'hsn code')),
        'UOM': parseText(c(line, 'uom')),
        'Ordered Qty': productQuantity,
        'Unit Price': unitPrice,
        'Discount': discount,
        'Other Rate': otherRate,
        'GST Rate': gstRate,
        'Basic Amount': lineBasic,
        'GST Amount': lineGst,
        'Total Amount': lineTotal,
        'Availability': parseText(c(line, 'availability')),
        'Required Qty': productQuantity,
        'Available Qty': 0,
        'Reserved Qty': 0,
        'Short Qty': 0,
        'Fulfillment Type': '',
        'Item Status': 'Pending',
        'Expected Date': '',
        'Remark': '',
        _mergedQty: productQuantity,
        _mergedBasic: lineBasic,
        _mergedGst: lineGst,
        _mergedTotal: lineTotal,
      };

      seenParts.set(partKey, itemRow);
      itemRows.push(itemRow);
    }

    // Apply merged quantities back to items and calculate order totals from items
    for (const item of seenParts.values()) {
      item['Ordered Qty'] = item._mergedQty;
      item['Required Qty'] = item._mergedQty;
      item['Basic Amount'] = item._mergedBasic;
      item['GST Amount'] = item._mergedGst;
      item['Total Amount'] = item._mergedTotal;
      orderValue += item._mergedBasic;
      gstAmount += item._mergedGst;
      totalAmount += item._mergedTotal;
      delete item._mergedQty;
      delete item._mergedBasic;
      delete item._mergedGst;
      delete item._mergedTotal;
    }

    orderRows.push({
      'Order ID': orderId,
      'Quotation No': group.quotationNo,
      'Order Number': group.orderNumber,
      'Customer ID': '',
      'Customer Name': group.customerName,
      'Order Date': today,
      'Order Received Date': isoToSheetDate(group.orderReceivedDate),
      'Customer PO No': '',
      'Customer PO Date': '',
      'Sales Person': group.salesPerson,
      'Division': group.division,
      'Source Of Enquiry': group.sourceOfEnquiry,
      'Payment Terms': group.paymentTerms,
      'Terms Of Delivery': group.termsOfDelivery,
      'Order Value': orderValue,
      'GST Amount': gstAmount,
      'Total Order Amount': totalAmount,
      // Won deals come from Customers (Order Status = Won), but the O2D
      // operational status starts as Processing. Material Required accepts
      // (Won OR Processing) + shortage during the transition.
      'Order Status': 'Processing',
      'Current Stage': stageForStatus('Processing'),
      'Priority': '',
      'Expected Delivery Date': '',
      'Order Remark': 'Created automatically from Customers (Order Status = Won)',
      'Created By': 'System Sync',
      'Created Date': today,
      'Updated By': '',
      'Updated Date': '',
    });
    createdOrderIds.push(orderId);
  }

  // 5. Append Orders first, then Order_Items (both purely additive).
  if (orderRows.length > 0) {
    await appendRows(SHEET_NAMES.ORDERS, orderRows);
  }
  if (itemRows.length > 0) {
    await appendRows(SHEET_NAMES.ORDER_ITEMS, itemRows);
  }

  // 6. Auto stock recalculation for all newly created orders in a single pass (atomic & high performance)
  if (createdOrderIds.length > 0) {
    try {
      await recalculateAllStockReservations({ forceFresh: true, user: 'System Sync' });
    } catch (err) {
      console.warn('[orders] Auto stock recalculation failed for synced orders:', err.message);
    }

    for (const orderId of createdOrderIds) {
      triggerEmailNotification({
        event: EMAIL_EVENTS.ORDER_WON,
        orderId,
        previousStage: 'New',
        newStage: 'Processing',
        recordData: { orderStatus: 'Processing' },
        extraDetails: { user: 'System Sync' },
      });
    }
  }

  logActivity({
    type: 'Orders Synced',
    user: 'System Sync',
    message: `Created ${orderRows.length} order(s) and ${itemRows.length} item(s) from Customers (Order Status = Won)`,
    meta: { entityType: 'Orders', department: 'Orders' },
  });

  return {
    ordersCreated: orderRows.length,
    itemsCreated: itemRows.length,
    skipped,
    orderIds: createdOrderIds,
    errors,
  };
}

/**
 * Gets all order items for a given order ID.
 * @param {boolean} fresh - true (default) bypasses the read cache and forces a
 *   Google Sheets re-read. Callers that are about to WRITE use the default so
 *   they never act on stale rows; pure read paths pass { fresh: false } to be
 *   served from the existing read cache (see googleSheetsService).
 */
export async function getOrderItems(orderId, { fresh = true } = {}) {
  const { headerRow, headerIndex, dataRows } = await readSheet(
    SHEET_NAMES.ORDER_ITEMS,
    { forceRefresh: fresh }
  );
  const results = [];
  dataRows.forEach((rowArray, idx) => {
    const obj = { __rowIndex: idx };
    headerIndex.forEach(({ colIndex, original }) => {
      const cell = rowArray[colIndex];
      if (cell === undefined || cell === null || cell === '') return;
      if (obj[original] === undefined || String(obj[original]).trim() === '') {
        obj[original] = cell;
      }
    });
    if (parseText(obj['Order ID']) === orderId) {
      results.push(serializeOrderItem(obj));
    }
  });
  return results;
}

function serializeOrderItem(row) {
  return {
    pendingInvoiceQty: parseNumber(row['Pending Invoice Qty']),
    pendingDispatchQty: parseNumber(row['Pending Dispatch Qty']),
    pendingDeliveryQty: parseNumber(row['Pending Delivery Qty']),
    inTransitQty: parseNumber(row['In Transit Qty']),
    itemFulfillmentStatus: parseText(row['Item Fulfillment Status']),
    orderItemId: parseText(row['Order Item ID']),
    orderId: parseText(row['Order ID']),
    customerId: parseText(row['Customer ID']),
    partNo: parseText(row['Part No']),
    description: parseText(row['Description']),
    hsnCode: parseText(row['HSN Code']),
    uom: parseText(row['UOM']),
    orderedQty: parseNumber(row['Ordered Qty']),
    unitPrice: parseNumber(row['Unit Price']),
    discount: parseNumber(row['Discount']),
    otherRate: parseNumber(row['Other Rate']),
    gstRate: parseNumber(row['GST Rate']),
    basicAmount: parseNumber(row['Basic Amount']),
    gstAmount: parseNumber(row['GST Amount']),
    totalAmount: parseNumber(row['Total Amount']),
    availability: parseText(row['Availability']),
    requiredQty: parseNumber(row['Required Qty']) || parseNumber(row['Ordered Qty']),
    availableQty: parseNumber(row['Available Qty']),
    reservedQty: parseNumber(row['Reserved Qty']),
    shortQty: parseNumber(row['Short Qty']),
    fulfillmentType: parseText(row['Fulfillment Type']),
    itemStatus: parseText(row['Item Status']),
    orderToCompanyStatus: parseText(row['Order to Company Status']) || (parseText(row['Item Status']) === 'Order to Company' ? 'Order to Company' : ''),
    orderToCompanyDate: parseText(row['Order to Company Date']) || '',
    expectedDate: parseText(row['Expected Date']),
    remark: parseText(row['Remark']),
    invoicedQty: parseNumber(row['Invoiced Qty']) || 0,
    dispatchedQty: parseNumber(row['Dispatched Qty']) || 0,
    deliveredQty: parseNumber(row['Delivered Qty']) || 0,
    __rowIndex: row.__rowIndex,
  };
}

/**
 * Checks stock for all items in an order by looking up inventory.
 * Updates Order_Items with Available Qty, Reserved Qty, Short Qty, Fulfillment Type, Item Status.
 * Updates Order with Order Status and Current Stage.
 * Returns { orderId, itemsChecked, itemsUpdated, orderUpdated, stageChanged, errors }
 */
export async function checkOrderStock(orderId, user = 'System') {
  const result = await recalculateAllStockReservations({ forceFresh: true, user });

  const newStatus = result.orderStatusesMap?.[orderId] || (result.movedToMR.includes(orderId) ? LIFECYCLE.MATERIAL_REQUIRED : LIFECYCLE.AVAILABLE);
  const newStage = result.orderStagesMap?.[orderId] || stageForStatus(newStatus);
  const hasShortage = result.orderShortagesMap?.get(orderId) ?? (newStatus === LIFECYCLE.MATERIAL_REQUIRED);

  return {
    orderId,
    itemsChecked: result.orderItemsCountMap?.[orderId] || 0,
    itemsUpdated: result.itemsUpdated,
    orderUpdated: result.ordersUpdated > 0,
    stageChanged:
      (result.movedToAvailable || []).includes(orderId) ||
      result.movedToProcessing.includes(orderId) ||
      result.movedToMR.includes(orderId),
    newStage,
    newStatus,
    hasShortage,
    materialAvailabilityStatus: newStatus === LIFECYCLE.ORDER_TO_COMPANY ? 'Order to Company' : (hasShortage ? 'Material Required' : 'Available'),
    timingMs: result.timingMs || null,
    errors: [],
  };
}

export async function recheckOrderStock(orderId, user = 'System') {
  return checkOrderStock(orderId, user);
}

/**
 * Re-checks stock for all active orders (Material Required, Order to Company, etc.)
 * against fresh inventory, updating Material Request availability and transitioning
 * orders to Available when all required items are fully allocated.
 */
export async function recheckMaterialRequiredOrders(user = 'Automatic Inventory Reconciliation/System') {
  try {
    const result = await recalculateAllStockReservations({ forceFresh: true, user });
    const movedOrders = [
      ...(result.movedToAvailable || []),
      ...(result.movedToProcessing || []),
    ];
    return {
      checkedOrders: result.checkedOrders,
      movedOrders,
      movedToAvailable: result.movedToAvailable || [],
      mrUpdated: result.mrUpdated || [],
      changedPartsCount: result.changedPartsCount || 0,
      errors: [],
    };
  } catch (err) {
    console.warn('[orders] Error rechecking Material Required orders:', err.message);
    return { checkedOrders: 0, movedOrders: [], movedToAvailable: [], mrUpdated: [], errors: [err.message] };
  }
}

/**
 * Controlled lifecycle transition for an Order. The ONLY supported way for
 * workflow actions (invoice/payment/dispatch/delivery/cancel) to change
 * Order Status. Validates via the state machine and rejects terminal jumps.
 */
export async function setOrderLifecycle(orderId, nextStatus, user = 'System', { allowTerminalSource = false, force = false } = {}) {
  await rejectManagedOrderMutation(orderId);
  const today = todaySheetDate();
  const target = normalizeLifecycle(nextStatus);

  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });
  let rowIndex = -1;
  let currentStatus = '';
  let currentStage = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Order ID']) === orderId) {
      rowIndex = i;
      currentStatus = normalizeLifecycle(parseText(rowObj['Order Status']));
      currentStage = parseText(rowObj['Current Stage']) || '';
      break;
    }
  }
  if (rowIndex === -1) {
    throw new Error('Order not found in Orders sheet');
  }

  if (currentStatus === target) {
    return { success: true, orderId, status: currentStatus, changed: false };
  }

  // force: Complete Delivery finalizes Order → Delivered even when the
  // Order lifecycle is out of sync (e.g. still Processing).
  if (!allowTerminalSource && !force) {
    const check = assertTransition(currentStatus, target);
    if (!check.ok) {
      return { success: false, orderId, error: check.error, status: currentStatus };
    }
  }

  await updateRow(SHEET_NAMES.ORDERS, rowIndex, {
    'Order Status': target,
    // Stage is a mirror of the master status — one vocabulary only.
    'Current Stage': stageForStatus(target),
    'Updated By': user,
    'Updated Date': today,
  });
  invalidateSheetCache(SHEET_NAMES.ORDERS);

  logActivity({
    type: 'Order Lifecycle',
    user,
    message: `Order ${orderId} status: ${currentStatus} → ${target}`,
    meta: {
      entityType: 'Orders',
      department: 'Orders',
      entityId: orderId,
      oldStatus: currentStatus,
      newStatus: target,
    },
  });

  if (currentStatus !== target) {
    if (target === 'Cancelled' || target === LIFECYCLE.CANCELLED) {
      try {
        await recalculateAllStockReservations({ forceFresh: true, user });
      } catch (err) {
        console.warn(`[orders] Stock recalculation failed after cancelling order ${orderId}:`, err.message);
      }
    }

    const isModuleManaged = ['ACCOUNTS', 'INVOICE', 'PAYMENT', 'DISPATCH', 'DELIVERY', 'DELIVERED', 'MATERIAL_REQUIRED'].includes(String(target).trim().toUpperCase());
    if (!isModuleManaged) {
      triggerEmailNotification({
        event: target === 'Processing' && currentStatus === 'Material Required' ? EMAIL_EVENTS.MATERIAL_AVAILABLE : EMAIL_EVENTS.ORDER_WON,
        orderId,
        previousStage: currentStatus,
        newStage: target,
        recordData: { orderStatus: target },
        extraDetails: { user, previousStatus: currentStatus },
      });
    }
  }

  return { success: true, orderId, status: target, previousStatus: currentStatus, changed: true };
}

/**
 * Updates specific fields on an Order row.
 * Order Status is NOT freely editable here — use setOrderLifecycle.
 * Allowed fields: Priority, Expected Delivery Date, Order Remark,
 * Current Stage, Customer PO No, Customer PO Date, Sales Person, Division.
 * A legacy 'Order Status' payload is only honored for Cancelled (cancel flow).
 */
export async function updateOrder(orderId, updates, user = 'System') {
  await rejectManagedOrderMutation(orderId);
  const today = todaySheetDate();

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Order ID']) === orderId) {
      rowIndex = i;
      oldStatus = normalizeLifecycle(parseText(rowObj['Order Status']));
      break;
    }
  }

  if (rowIndex === -1) {
    throw new Error('Order not found in Orders sheet');
  }

  const allowedFields = [
    'Priority', 'Expected Delivery Date', 'Order Remark',
    'Customer PO No', 'Customer PO Date', 'Sales Person',
    'Division', 'Payment Terms', 'Terms Of Delivery',
  ];

  const sanitizedUpdates = {};
  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      sanitizedUpdates[field] = updates[field];
    }
  }

  // Free-form status changes are rejected except cancellation via legacy payload.
  let lifecycleChanged = false;
  if (updates['Order Status'] !== undefined) {
    const requested = normalizeLifecycle(updates['Order Status']);
    if (requested === LIFECYCLE.CANCELLED) {
      if (isTerminal(oldStatus) && oldStatus !== LIFECYCLE.CANCELLED) {
        throw new Error(`Order is ${oldStatus} and cannot be cancelled.`);
      }
      if (oldStatus !== LIFECYCLE.CANCELLED) {
        sanitizedUpdates['Order Status'] = LIFECYCLE.CANCELLED;
        sanitizedUpdates['Current Stage'] = stageForStatus(LIFECYCLE.CANCELLED);
        lifecycleChanged = true;
      }
    } else if (requested !== oldStatus) {
      throw new Error(
        'Order Status cannot be edited directly. Use the workflow actions (invoice, payment, dispatch, delivery) or cancel the order.'
      );
    }
  }

  if (Object.keys(sanitizedUpdates).length === 0) {
    return { updated: 0, orderId };
  }

  sanitizedUpdates['Updated By'] = user;
  sanitizedUpdates['Updated Date'] = today;

  await updateRow(SHEET_NAMES.ORDERS, rowIndex, sanitizedUpdates);

  const newStatus = sanitizedUpdates['Order Status'] || oldStatus;
  if (newStatus !== oldStatus) {
    logActivity({
      type: lifecycleChanged ? 'Order Cancelled' : 'Order Updated',
      user,
      message: `Order ${orderId} status updated: ${oldStatus} → ${newStatus}`,
      meta: {
        entityType: 'Orders',
        department: 'Orders',
        entityId: orderId,
        oldStatus,
        newStatus,
      },
    });

    if (newStatus && newStatus!=='Cancelled' && oldStatus !== newStatus) {
      const isModuleManaged = ['ACCOUNTS', 'INVOICE', 'PAYMENT', 'DISPATCH', 'DELIVERY', 'DELIVERED', 'MATERIAL_REQUIRED'].includes(String(newStatus).trim().toUpperCase());
      if (!isModuleManaged) {
        triggerEmailNotification({
          event: newStatus === 'Processing' && oldStatus === 'Material Required' ? EMAIL_EVENTS.MATERIAL_AVAILABLE : EMAIL_EVENTS.ORDER_WON,
          orderId,
          previousStage: oldStatus,
          newStage: newStatus,
          recordData: { orderStatus: newStatus },
          extraDetails: { user, previousStatus: oldStatus },
        });
      }
    }
  }

  const autoRecheck=lifecycleChanged ? await recalculateAllStockReservations({forceFresh:true,user}) : null;
  return { updated: Object.keys(sanitizedUpdates).length, orderId, autoRecheck };
}

/** True when items may still be added/edited/deleted on this order. */
function assertItemsEditable(order) {
  if (order?.accounts) throw new Error('Accounts orders have locked items.');
  if (!order) throw new Error('Order not found.');
  const status = normalizeLifecycle(order.orderStatus);
  if (status === LIFECYCLE.CANCELLED) {
    throw new Error('Cannot modify items on a Cancelled order.');
  }
  if (status === LIFECYCLE.DELIVERED || status === LIFECYCLE.CLOSED) {
    throw new Error(`Cannot modify items on a ${status} order.`);
  }
}

/**
 * Reads a single order by Order ID from the Orders sheet.
 * Avoids reading all orders — only the matching row is parsed.
 * Order Value backfill is done in-memory from items (never written on GET).
 */
export async function getOrderById(orderId, { fresh = true } = {}) {
  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: fresh });
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    // Same duplicate-header rule as getRows(): keep the first non-empty value.
    headerIndex.forEach(({ colIndex, original }) => {
      const cell = dataRows[i][colIndex];
      if (cell === undefined || cell === null || cell === '') return;
      if (rowObj[original] === undefined || String(rowObj[original]).trim() === '') {
        rowObj[original] = cell;
      }
    });
    if (parseText(rowObj['Order ID']) === orderId) {
      return serializeOrder(rowObj);
    }
  }
  return null;
}

/**
 * Gets order details with items and stock info for the order detail view.
 * Also includes partial-fulfillment totals and related module references
 * (invoice / MR) so the UI can show one lifecycle + one next action.
 *
 * @param {boolean} fresh - forwarded to getOrderItems. Read paths (order detail,
 *   Material Request detail) pass { fresh: false } to be served from the read
 *   cache; mutation paths keep the default (forced re-read) behavior.
 */
export async function getOrderWithItems(orderId, { fresh = true } = {}) {
  const order = await getOrderById(orderId, { fresh });
  if (!order) return null;

  // Independent reads: Order_Items / Invoices / Material_Requests / Payments / Dispatch / Delivery
  // sheets and none of them is derived from another. Failures stay isolated
  // per sheet.
  const [items, invoiceRows, mrRows, paymentRows, dispatchRows, deliveryRows, inventoryData, allItemRows, allOrdersRows, customerRows] = await Promise.all([
    getOrderItems(orderId, { fresh }),
    getRows(SHEET_NAMES.INVOICES).catch(() => null),
    getRows(SHEET_NAMES.MATERIAL_REQUESTS).catch(() => null),
    getRows(SHEET_NAMES.PAYMENTS).catch(() => null),
    getRows(SHEET_NAMES.DISPATCH).catch(() => null),
    getRows(SHEET_NAMES.DELIVERY).catch(() => null),
    loadInventory({ forceRefresh: false }).catch(() => ({ records: [] })),
    getRows(SHEET_NAMES.ORDER_ITEMS).catch(() => []),
    getRows(SHEET_NAMES.ORDERS).catch(() => []),
    getRows(SHEET_NAMES.CUSTOMERS).catch(() => []),
  ]);

  // Compute physical stock and order-wise reserved stock maps for items
  const physicalStockMap = new Map();
  const inventoryRecords = inventoryData?.records || [];
  for (const rec of inventoryRecords) {
    if (rec.hasPartNo) {
      physicalStockMap.set(rec.partNo.trim().toLowerCase(), parseNumberOrZero(rec.calc?.totalQty));
    }
  }

  const activeOrderIds = new Set(
    (allOrdersRows || [])
      .filter((r) => !isTerminal(parseText(r['Order Status'] || r['order status'])))
      .map((r) => parseText(r['Order ID'] || r['order id']))
  );

  const totalReservedMap = new Map();
  for (const r of allItemRows || []) {
    const oid = parseText(r['Order ID'] || r['order id']);
    if (!activeOrderIds.has(oid)) continue;
    const pKey = parseText(r['Part No'] || r['part no']).trim().toLowerCase();
    const resQty = Math.max(0,parseNumberOrZero(r['Reserved Qty'] || r['reserved qty'])-parseNumberOrZero(r['Dispatched Qty']));
    if (pKey && resQty > 0) {
      totalReservedMap.set(pKey, (totalReservedMap.get(pKey) || 0) + resQty);
    }
  }

  // Enrich items with physical stock, reserved for other orders, free stock, and stock availability status
  if (items && items.length > 0) {
    for (const item of items) {
      const pKey = (item.partNo || '').trim().toLowerCase();
      const physicalStock = physicalStockMap.get(pKey) || 0;
      const totalReservedAll = totalReservedMap.get(pKey) || 0;
      const currentReserved = Math.max(0,(item.reservedQty || 0)-(item.dispatchedQty||0));
      const reservedOtherOrders = Math.max(0, totalReservedAll - currentReserved);
      const freeStock = Math.max(0, physicalStock - totalReservedAll);
      const shortQty = item.shortQty || 0;

      let stockStatus = 'Full Stock';
      if (shortQty > 0) {
        if (item.fulfillmentType === 'Pending') {
          stockStatus = 'Stock Check Pending';
        } else if (physicalStock > 0 && reservedOtherOrders > 0) {
          stockStatus = 'Stock Transfer Required';
        } else if (physicalStock === 0) {
          stockStatus = 'Stock Not Available';
        } else {
          stockStatus = 'Material Required';
        }
      }

      item.physicalStock = physicalStock;
      item.reservedOtherOrders = reservedOtherOrders;
      item.freeStock = freeStock;
      item.stockStatus = stockStatus;
    }
  }

  // Order value backfill from items (in-memory only, never writes on GET).
  // Computed from items already fetched — avoids a second full Order_Items read.
  if ((order.orderValue === null || order.orderValue === 0) && items.length > 0) {
    const sumBasic = items.reduce((sum, item) => {
      let b = item.basicAmount || 0;
      if (b <= 0) {
        const qty = item.orderedQty || item.requiredQty || 0;
        const effectivePrice = resolveEffectivePrice(item.unitPrice, item.otherRate);
        const discount = item.discount || 0;
        b = Math.max(0, qty * effectivePrice - discount);
      }
      return sum + b;
    }, 0);

    const sumGst = items.reduce((sum, item) => {
      let g = item.gstAmount || 0;
      if (g <= 0) {
        let b = item.basicAmount || 0;
        if (b <= 0) {
          const qty = item.orderedQty || item.requiredQty || 0;
          const effectivePrice = resolveEffectivePrice(item.unitPrice, item.otherRate);
          const discount = item.discount || 0;
          b = Math.max(0, qty * effectivePrice - discount);
        }
        const rate = item.gstRate || 0;
        if (rate > 0) g = (b * rate) / 100;
      }
      return sum + g;
    }, 0);

    const sumTotal = items.reduce((sum, item) => {
      let t = item.totalAmount || 0;
      if (t <= 0) {
        let b = item.basicAmount || 0;
        if (b <= 0) {
          const qty = item.orderedQty || item.requiredQty || 0;
          const effectivePrice = resolveEffectivePrice(item.unitPrice, item.otherRate);
          const discount = item.discount || 0;
          b = Math.max(0, qty * effectivePrice - discount);
        }
        let g = item.gstAmount || 0;
        if (g <= 0) {
          const rate = item.gstRate || 0;
          if (rate > 0) g = (b * rate) / 100;
        }
        t = b + g;
      }
      return sum + t;
    }, 0);

    if (sumBasic > 0 || sumTotal > 0) {
      order.orderValue = sumBasic > 0 ? sumBasic : sumTotal;
      order.gstAmount = sumGst;
      order.totalOrderAmount = sumTotal > 0 ? sumTotal : sumBasic;
    }
  }

  // Calculate summary from items (authoritative source)
  const summary = items.reduce(
    (acc, item) => {
      acc.totalRequired += item.requiredQty || 0;
      acc.totalAvailable += item.availableQty || 0;
      acc.totalReserved += item.reservedQty || 0;
      acc.totalShort += item.shortQty || 0;
      acc.totalInvoiced += item.invoicedQty || 0;
      acc.totalDispatched += item.dispatchedQty || 0;
      acc.totalDelivered += item.deliveredQty || 0;
      return acc;
    },
    { totalRequired: 0, totalAvailable: 0, totalReserved: 0, totalShort: 0, totalInvoiced: 0, totalDispatched: 0, totalDelivered: 0 }
  );

  // Derive hasShortage from actual item-level data (any item not fully available = shortage)
  summary.hasShortage = summary.totalShort > 0;
  summary.hasStockTransferRequired = items.some((i) => i.stockStatus === 'Stock Transfer Required');
  summary.hasStockNotAvailable = items.some((i) => i.stockStatus === 'Stock Not Available');
  summary.hasStockCheckPending = items.some((i) => i.stockStatus === 'Stock Check Pending');

  // Partial fulfillment quantities
  summary.totalPendingInvoice = Math.max(summary.totalRequired - summary.totalInvoiced, 0);
  summary.totalPendingDelivery = Math.max(summary.totalRequired - summary.totalDelivered, 0);
  summary.partiallyFulfilled = summary.totalInvoiced > 0 && summary.totalPendingInvoice > 0;

  // Derive allItemsFullyAvailable from item fulfillmentType (authoritative per-item state)
  const stockChecked = items.length > 0 && items.some((item) => item.fulfillmentType && item.fulfillmentType.trim() !== '');
  summary.allItemsFullyAvailable = stockChecked && items.every((item) => item.fulfillmentType === 'Full Stock');
  summary.stockChecked = stockChecked;

  // Qty still invoiceable now: min(remaining, available) per item
  summary.invoiceableQty = items.reduce((sum, item) => {
    const ordered = item.requiredQty || item.orderedQty || 0;
    const invoiced = item.invoicedQty || 0;
    const remaining = Math.max(ordered - invoiced, 0);
    const available = item.availableQty || 0;
    return sum + Math.min(remaining, available);
  }, 0);

  // Related module references (resolved via Order ID — status stays on Orders)
  let invoice = null;
  let invoices = [];
  let materialRequest = null;
  if (invoiceRows) {
    const active = invoiceRows
      .filter((r) => parseText(r['Order ID']) === orderId && parseText(r['Invoice ID']))
      .filter((r) => parseText(r['Invoice Status']).toLowerCase() !== 'cancelled');
    invoices = active.map((row) => ({
      invoiceId: parseText(row['Invoice ID']),
      invoiceNumber: parseText(row['Invoice Number']),
      invoiceStatus: parseText(row['Invoice Status']) || 'Draft',
      invoiceDate: normalizeExcelDate(row['Invoice Date']) || parseText(row['Invoice Date']) || '',
      billingType: parseText(row['Billing Type']),
      billingAddress: parseText(row['Billing Address']),
      shippingAddress: parseText(row['Shipping Address']),
      gstNo: parseText(row['GST No']),
      basicAmount: parseNumber(row['Basic Amount']),
      gstAmount: parseNumber(row['GST Amount']),
      otherAmount: parseNumber(row['Other Amount']),
      discount: parseNumber(row['Discount']),
      totalInvoiceAmount: parseNumber(row['Total Invoice Amount']),
      paymentTerms: parseText(row['Payment Terms']),
      createdBy: parseText(row['Created By']),
      createdDate: parseText(row['Created Date']),
      remark: parseText(row['Remark']),
    }));
    if (invoices.length > 0) {
      invoice = invoices[invoices.length - 1];
    }
  } /* else: invoices sheet unavailable */

  if (mrRows) {
    const activeMr = mrRows
      .filter((r) => parseText(r['Order ID']) === orderId && parseText(r['Material Request ID']))
      .filter((r) => parseText(r['Status']).toLowerCase() !== 'cancelled');
    if (activeMr.length > 0) {
      const row = activeMr[activeMr.length - 1];
      const rawItemArrangementData = parseText(row['Item Arrangement Data']);
      let itemArrangementData = {};
      try {
        if (rawItemArrangementData) itemArrangementData = JSON.parse(rawItemArrangementData);
      } catch (_) {}

      const rawStatus = parseText(row['Status']) || 'Pending';
      const isCompleted = rawStatus.toLowerCase() === 'completed';
      const effectiveStatus = (!summary.hasShortage && rawStatus === 'Pending') ? 'Completed' : rawStatus;
      const effectiveShortQty = (isCompleted || !summary.hasShortage) ? 0 : (parseNumber(row['Short Qty']) || 0);

      if (!summary.hasShortage && rawStatus === 'Pending') {
        resolveMaterialRequestForOrder(orderId, 'System').catch((err) => {
          console.warn('[orders] Auto-resolve MR failed:', err.message);
        });
      }

      materialRequest = {
        mrId: parseText(row['Material Request ID']),
        orderId,
        status: effectiveStatus,
        shortQty: effectiveShortQty,
        requiredQty: parseNumber(row['Required Qty']) || 0,
        availableQty: parseNumber(row['Available Qty']) || 0,
        requestDate: normalizeExcelDate(row['Request Date']) || parseText(row['Request Date']) || '',
        requestedBy: parseText(row['Requested By']) || 'System',
        department: parseText(row['Department']) || 'Orders',
        priority: parseText(row['Priority']) || 'Normal',
        adminStatus: parseText(row['Admin Status']) || '',
        adminRemark: parseText(row['Admin Remark']) || '',
        approvalDate: normalizeExcelDate(row['Approval Date']) || parseText(row['Approval Date']) || '',
        arrangingFrom: parseText(row['Arranging From']) || '',
        arrangementOrderNumber: parseText(row['Arrangement Order Number']) || '',
        arrangementOrderDate: normalizeExcelDate(row['Arrangement Order Date']) || parseText(row['Arrangement Order Date']) || '',
        deliveryUnder: parseText(row['Delivery Under']) || '',
        trackingId: parseText(row['Tracking ID']) || '',
        estimatedTimeArrival: normalizeExcelDate(row['Estimated Time Arrival']) || parseText(row['Estimated Time Arrival']) || '',
        completedDate: normalizeExcelDate(row['Completed Date']) || parseText(row['Completed Date']) || '',
        completedBy: parseText(row['Completed By']) || '',
        itemArrangementData,
      };

      if (items && items.length > 0) {
        materialRequest.items = items.map((item) => {
          const key = parseText(item.orderItemId || item.partNo || '');
          const data = itemArrangementData[key] || itemArrangementData[item.partNo] || {};
          const req = parseNumberOrZero(item.requiredQty || item.orderedQty);
          const sh = parseNumberOrZero(item.shortQty);
          const isShort = sh > 0;
          const tgt = isShort ? sh : 0;
          const rawArranged = parseNumberOrZero(data.arrangedQty);
          const arrQty = isShort ? Math.max(0, Math.min(rawArranged, tgt)) : 0;
          const remQty = isShort ? Math.max(0, tgt - arrQty) : 0;

          let st = 'Arranged';
          if (isShort) {
            if (arrQty >= tgt) st = 'Arranged';
            else if (arrQty > 0) st = 'Partially Arranged';
            else st = 'Pending';
          }

          return {
            ...item,
            arrangedQty: arrQty,
            remainingQty: remQty,
            itemArrangementStatus: st,
            arrangementRemark: parseText(data.remark || ''),
          };
        });
      }
    }
  } /* else: MR sheet unavailable */

  // Load user map to resolve User IDs (e.g. USR-20261017-0007) to User Full Names
  const users = await listUsers().catch(() => []);
  const userMap = new Map();
  for (const u of users) {
    const name = u.fullName || u.username || u.userId;
    if (u.userId) userMap.set(String(u.userId).trim().toLowerCase(), name);
    if (u.username) userMap.set(String(u.username).trim().toLowerCase(), name);
    if (u.email) userMap.set(String(u.email).trim().toLowerCase(), name);
  }

  const resolveUserName = (raw) => {
    if (!raw) return '';
    const trimmed = String(raw).trim();
    if (!trimmed) return '';
    const mapped = userMap.get(trimmed.toLowerCase());
    return mapped || trimmed;
  };

  for (const inv of invoices) {
    inv.createdBy = resolveUserName(inv.createdBy);
  }
  if (invoice) {
    invoice.createdBy = resolveUserName(invoice.createdBy);
  }

  let payments = [];
  let payment = null;
  if (paymentRows) {
    const active = paymentRows
      .filter((r) => parseText(r['Order ID']) === orderId && parseText(r['Payment ID']))
      .filter((r) => parseText(r['Payment Status']).toLowerCase() !== 'cancelled');
    payments = active.map((row) => ({
      paymentId: parseText(row['Payment ID']),
      invoiceId: parseText(row['Invoice ID']),
      orderId,
      paymentAmount: parseNumber(row['Payment Amount']),
      invoiceAmount: parseNumber(row['Invoice Amount']),
      paymentDate: normalizeExcelDate(row['Payment Date']) || parseText(row['Payment Date']) || '',
      paymentMode: parseText(row['Payment Mode']),
      transactionReference: parseText(row['Transaction Reference']),
      bank: parseText(row['Bank']),
      paymentStatus: parseText(row['Payment Status']) || 'Pending',
      verifiedBy: resolveUserName(parseText(row['Verified By'])),
      verificationDate: normalizeExcelDate(row['Verification Date']) || parseText(row['Verification Date']) || '',
      remark: parseText(row['Remark']),
    }));
    if (payments.length > 0) {
      payment = payments[payments.length - 1];
    }
  }

  let dispatches = [];
  let dispatch = null;
  if (dispatchRows) {
    const active = dispatchRows
      .filter((r) => parseText(r['Order ID']) === orderId && parseText(r['Dispatch ID']))
      .filter((r) => parseText(r['Dispatch Status']).toLowerCase() !== 'cancelled');
    dispatches = active.map((row) => {
      const transport = parseTransporter(row['Transporter']);
      return {
        dispatchId: parseText(row['Dispatch ID']),
        orderId,
        invoiceId: parseText(row['Invoice ID']),
        dispatchNumber: parseText(row['Dispatch Number']),
        dispatchDate: normalizeExcelDate(row['Dispatch Date']) || parseText(row['Dispatch Date']) || '',
        transporter: transport.name,
        transportPayBy: transport.payBy,
        transportAmount: transport.amount,
        vehicleNumber: parseText(row['Vehicle Number']),
        lrNumber: parseText(row['LR Number']),
        dispatchQty: parseNumberOrZero(row['Dispatch Qty']),
        dispatchStatus: parseText(row['Dispatch Status']) || 'Pending',
        dispatchAddress: parseText(row['Dispatch Address']),
        preparedBy: resolveUserName(parseText(row['Prepared By'])),
        approvedBy: resolveUserName(parseText(row['Approved By'])),
        remark: parseText(row['Remark']),
      };
    });
    if (dispatches.length > 0) {
      dispatch = dispatches[dispatches.length - 1];
    }
  }

  let deliveries = [];
  let delivery = null;
  if (deliveryRows) {
    const active = deliveryRows
      .filter((r) => parseText(r['Order ID']) === orderId && parseText(r['Delivery ID']))
      .filter((r) => parseText(r['Delivery Status']).toLowerCase() !== 'cancelled');
    deliveries = active.map((row) => ({
      deliveryId: parseText(row['Delivery ID']),
      orderId,
      dispatchId: parseText(row['Dispatch ID']),
      deliveryDate: normalizeExcelDate(row['Delivery Date']) || parseText(row['Delivery Date']) || '',
      receivedBy: resolveUserName(parseText(row['Received By'])),
      receiverContact: parseText(row['Receiver Contact']),
      podNumber: parseText(row['POD Number']),
      podFile: parseText(row['POD File']),
      deliveryStatus: parseText(row['Delivery Status']) || 'Pending',
      deliveryRemark: parseText(row['Delivery Remark']),
      verifiedBy: resolveUserName(parseText(row['Verified By'])),
      verificationDate: normalizeExcelDate(row['Verification Date']) || parseText(row['Verification Date']) || '',
    }));
    if (deliveries.length > 0) {
      delivery = deliveries[deliveries.length - 1];
    }
  }

  const engine = await getFinancialSummaryEngine({
    ordersRows: allOrdersRows || [],
    invoiceRows: invoiceRows || [],
    paymentRows: paymentRows || [],
  });

  order.financialSummary = engine.getOrderFinancialSummary(order.orderId);
  order.customerOutstandingSummary = engine.getCustomerOutstandingSummary(order.orderId, order.customerId, order.customerName);
  order.previousOutstanding = order.customerOutstandingSummary;

  let customer = null;
  if (customerRows && customerRows.length > 0) {
    const custRow = customerRows.find((r) =>
      (order.customerId && parseText(r['Customer ID']) === order.customerId) ||
      (order.customerName && parseText(r['Customer Name'])?.toLowerCase() === order.customerName?.toLowerCase())
    );
    if (custRow) {
      customer = {
        customerId: parseText(custRow['Customer ID']),
        customerName: parseText(custRow['Customer Name']),
        gstNo: parseText(custRow['GST NO']),
        address: parseText(custRow['Full Address with GST']) || parseText(custRow['Full Address']),
        stateName: parseText(custRow['State Name']),
        stateCode: parseText(custRow['State Code']),
        contactPerson: parseText(custRow['Contact Person']),
        contactNumber: parseText(custRow['Contact Number']),
        email: parseText(custRow['Email Id To']),
        division: parseText(custRow['Division']),
        paymentTerms: parseText(custRow['Payment Terms']),
        termsOfDelivery: parseText(custRow['Terms Of Delivery']),
        validity: parseText(custRow['Validity']) || parseText(custRow['Quotation Validity']),
      };
    }
  }

  if (PRE_INVOICE_STATUSES.has(order.orderStatus) && !summary.hasShortage) {
    order.orderStatus = 'Available';
  }

  return { order, items, summary, invoice, invoices, materialRequest, payment, dispatch, delivery, payments, dispatches, deliveries, customer };
}

/**
 * Checks if an order is eligible for closure.
 * Validates: all items Ready, invoice exists & not cancelled, payment satisfied,
 * dispatch completed, delivery completed, POD verified where applicable.
 */
export async function checkOrderClosureEligibility(orderId) {
  const pending = [];

  // 1. Load order
  const orders = await getOrders({status:'all'});
  const order = orders.find((o) => o.orderId === orderId);
  if (!order) {
    return { eligible: false, pending: ['Order not found'] };
  }

  if (order.orderStatus === 'Closed') {
    return { eligible: false, pending: ['Order is already Closed'] };
  }

  if (order.orderStatus === 'Cancelled') {
    return { eligible: false, pending: ['Order is Cancelled'] };
  }

  // 2. Check all items are Ready
  const items = await getOrderItems(orderId);
  const nonReadyItems = items.filter((item) => item.itemStatus !== 'Ready');
  if (nonReadyItems.length > 0) {
    pending.push(`${nonReadyItems.length} item(s) not Ready (${nonReadyItems.map((i) => i.partNo || i.orderItemId).join(', ')})`);
  }

  // 3. Check invoice exists and is not cancelled
  const invoiceRows = await getRows(SHEET_NAMES.INVOICES);
  const orderInvoices = invoiceRows.filter((r) => parseText(r['Order ID']) === orderId);
  const activeInvoice = orderInvoices.find((r) => {
    const status = parseText(r['Invoice Status']).toLowerCase();
    return status !== 'cancelled';
  });

  if (!activeInvoice) {
    pending.push('No active Invoice (all invoices are cancelled or missing)');
  }

  // 4. Check payment condition - look at Payments for the invoice
  if (activeInvoice) {
    const invoiceId = parseText(activeInvoice['Invoice ID']);
    const invoiceAmount = parseNumber(activeInvoice['Total Invoice Amount']) || 0;
    const paymentRows = await getRows(SHEET_NAMES.PAYMENTS);
    const invoicePayments = paymentRows.filter((r) => parseText(r['Invoice ID']) === invoiceId);

    const totalPaid = invoicePayments.reduce((sum, p) => {
      const status = parseText(p['Payment Status']).toLowerCase();
      if (status === 'verified' || status === 'cleared') {
        return sum + (parseNumber(p['Payment Amount']) || 0);
      }
      return sum;
    }, 0);

    const paymentTerms = parseText(order.paymentTerms).toLowerCase();
    if (paymentTerms.includes('full') || paymentTerms.includes('100')) {
      if (totalPaid < invoiceAmount - 0.01) {
        pending.push(`Payment incomplete: paid ${totalPaid} of ${invoiceAmount}`);
      }
    }
  }

  // 5. Check dispatch completed
  const dispatchRows = await getRows(SHEET_NAMES.DISPATCH);
  const orderDispatches = dispatchRows.filter((r) => parseText(r['Order ID']) === orderId);
  const completedDispatches = orderDispatches.filter((r) =>
    parseText(r['Dispatch Status']).toLowerCase() === 'completed'
  );

  if (orderDispatches.length === 0) {
    pending.push('No Dispatch created');
  } else if (completedDispatches.length === 0) {
    pending.push('Dispatch not yet Completed');
  }

  // 6. Check delivery completed and POD verified
  const deliveryRows = await getRows(SHEET_NAMES.DELIVERY);
  const orderDeliveries = deliveryRows.filter((r) => parseText(r['Order ID']) === orderId);
  const completedDeliveries = orderDeliveries.filter((r) =>
    parseText(r['Delivery Status']).toLowerCase() === 'completed' ||
    parseText(r['Delivery Status']).toLowerCase() === 'verified'
  );

  if (orderDeliveries.length === 0) {
    pending.push('No Delivery created');
  } else {
    // Check POD verification for deliveries that have POD
    const deliveriesNeedingPOD = orderDeliveries.filter((r) => {
      const podNumber = parseText(r['POD Number']);
      const status = parseText(r['Delivery Status']).toLowerCase();
      return podNumber && status !== 'completed' && status !== 'verified';
    });

    if (deliveriesNeedingPOD.length > 0) {
      pending.push(`${deliveriesNeedingPOD.length} Delivery(ies) pending POD verification`);
    }

    if (completedDeliveries.length === 0 && orderDeliveries.length > 0) {
      pending.push('Delivery not yet Completed');
    }
  }

  return {
    eligible: pending.length === 0,
    pending,
    order,
  };
}

/**
 * Closes an order after verifying all conditions are met.
 * Sets Order Status = Closed, Current Stage = Closed (mirrors the master status).
 */
export async function closeOrder(orderId, user = 'System') {
  await rejectManagedOrderMutation(orderId);
  const today = todaySheetDate();

  const eligibility = await checkOrderClosureEligibility(orderId);
  if (!eligibility.eligible) {
    return { success: false, errors: eligibility.pending };
  }

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  let oldStage = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Order ID']) === orderId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Order Status']) || '';
      oldStage = parseText(rowObj['Current Stage']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, errors: ['Order not found in Orders sheet'] };
  }

  await updateRow(SHEET_NAMES.ORDERS, rowIndex, {
    'Order Status': 'Closed',
    'Current Stage': stageForStatus('Closed'),
    'Updated By': user,
    'Updated Date': today,
  });

  logActivity({
    type: 'Order Closed',
    user,
    message: `Order ${orderId} closed. All steps verified: items ready, invoiced, dispatched, delivered.`,
    meta: {
      entityType: 'Orders',
      department: 'Orders',
      entityId: orderId,
      oldStatus,
      newStatus: 'Closed',
    },
  });



  return {
    success: true,
    orderId,
    oldStatus,
    oldStage,
  };
}

/**
 * Adds a new Order Item to an existing order.
 * Validates that the Part No exists in inventory and that no duplicate
 * Part No exists within the same order.
 * After adding, runs stock check to calculate Available/Reserved/Short.
 */
export async function addOrderItem(orderId, partNo, requiredQty, user = 'System') {
  await rejectManagedOrderMutation(orderId);
  if (!orderId || !partNo || !requiredQty || requiredQty <= 0) {
    throw new Error('orderId, partNo, and a positive requiredQty are required.');
  }

  // Verify order exists
  const orders = await getOrders();
  const order = orders.find((o) => o.orderId === orderId);
  if (!order) throw new Error('Order not found.');
  assertItemsEditable(order);

  // Verify part exists in inventory
  const inventoryPart = await findByPartNo(partNo.trim());
  if (!inventoryPart) {
    throw new Error(`Part Number "${partNo}" not found in inventory.`);
  }

  // Check for duplicate Part No within the same order
  const existingItems = await getOrderItems(orderId);
  const duplicate = existingItems.find(
    (item) => item.partNo && item.partNo.trim().toLowerCase() === partNo.trim().toLowerCase()
  );
  if (duplicate) {
    throw new Error(`Part Number "${partNo}" already exists in this order (Item: ${duplicate.orderItemId}).`);
  }

  // Load fresh order items sheet for ID generation
  let existingItemIds = [];
  try {
    const { dataRows, headerIndex } = await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });
    const idCol = headerIndex.find((h) => h.baseNormalized === 'order item id');
    if (idCol) {
      for (const row of dataRows) {
        const id = parseText(row[idCol.colIndex]);
        if (id) existingItemIds.push(id);
      }
    }
  } catch {
    // If we can't read existing items, proceed with empty list
  }

  const itemId = await generateId(SHEET_NAMES.ORDER_ITEMS, existingItemIds);
  const today = todaySheetDate();

  const unitPrice = parseNumberOrZero(inventoryPart.unitPrice || inventoryPart.rate || inventoryPart.price || inventoryPart['Unit Price'] || inventoryPart['Rate']);
  const gstRate = parseNumberOrZero(inventoryPart.gstRate || inventoryPart['GST Rate'] || 18);
  const basicAmount = requiredQty * unitPrice;
  const gstAmount = (basicAmount * gstRate) / 100;
  const totalAmount = basicAmount + gstAmount;

  const itemRow = {
    'Order Item ID': itemId,
    'Order ID': orderId,
    'Customer ID': order.customerId || '',
    'Part No': partNo.trim(),
    'Description': inventoryPart.description || parseText(inventoryPart['Description']) || '',
    'HSN Code': inventoryPart.hsnCode || parseText(inventoryPart['HSN Code']) || '',
    'UOM': inventoryPart.uom || parseText(inventoryPart['UOM']) || 'NOS',
    'Ordered Qty': requiredQty,
    'Unit Price': unitPrice,
    'Discount': 0,
    'Other Rate': 0,
    'GST Rate': gstRate,
    'Basic Amount': basicAmount,
    'GST Amount': gstAmount,
    'Total Amount': totalAmount,
    'Availability': inventoryPart.calc?.stockStatus || parseText(inventoryPart['Availability']) || '',
    'Required Qty': requiredQty,
    'Available Qty': 0,
    'Reserved Qty': 0,
    'Short Qty': 0,
    'Fulfillment Type': '',
    'Item Status': 'Pending',
    'Expected Date': '',
    'Remark': '',
  };

  await appendRows(SHEET_NAMES.ORDER_ITEMS, [itemRow]);

  // Run stock check to calculate Available/Reserved/Short for the new item
  try {
    await checkOrderStock(orderId, user);
  } catch (err) {
    console.warn(`[orders] Auto stock check failed after adding item: ${err.message}`);
  }

  logActivity({
    type: 'Order Item Added',
    user,
    message: `Added Part ${partNo} (Qty: ${requiredQty}) to Order ${orderId}`,
    meta: { entityType: 'Order Items', department: 'Orders', entityId: itemId, orderId },
  });

  return { success: true, itemId, orderId, partNo: partNo.trim(), requiredQty };
}

/**
 * Updates an existing Order Item.
 * Only allows changing Part No and Required Qty.
 * Automatically fetches Description from inventory when Part No changes.
 * After updating, runs stock check to recalculate values.
 */
export async function updateOrderItem(orderId, orderItemId, updates, user = 'System') {
  await rejectManagedOrderMutation(orderId);
  if (!orderId || !orderItemId) {
    throw new Error('orderId and orderItemId are required.');
  }

  // Terminal-order protection (Cancelled / Delivered / Closed)
  {
    const orders = await getOrders();
    const order = orders.find((o) => o.orderId === orderId);
    assertItemsEditable(order);
  }

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });

  let rowIndex = -1;
  let currentItem = null;
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Order Item ID']) === orderItemId &&
        parseText(rowObj['Order ID']) === orderId) {
      rowIndex = i;
      currentItem = rowObj;
      break;
    }
  }

  if (rowIndex === -1 || !currentItem) {
    throw new Error('Order Item not found.');
  }

  const safeUpdates = {};
  const newPartNo = updates.partNo !== undefined ? updates.partNo.trim() : parseText(currentItem['Part No']);
  const newRequiredQty = updates.requiredQty !== undefined ? Number(updates.requiredQty) : parseNumberOrZero(currentItem['Required Qty']);

  if (newRequiredQty <= 0) {
    throw new Error('Required Quantity must be a positive number.');
  }

  // If Part No changed, validate it exists in inventory
  if (updates.partNo !== undefined && updates.partNo.trim() !== parseText(currentItem['Part No'])) {
    const inventoryPart = await findByPartNo(updates.partNo.trim());
    if (!inventoryPart) {
      throw new Error(`Part Number "${updates.partNo}" not found in inventory.`);
    }

    // Check for duplicate Part No within the same order
    const existingItems = await getOrderItems(orderId);
    const duplicate = existingItems.find(
      (item) => item.orderItemId !== orderItemId &&
        item.partNo && item.partNo.trim().toLowerCase() === updates.partNo.trim().toLowerCase()
    );
    if (duplicate) {
      throw new Error(`Part Number "${updates.partNo}" already exists in this order (Item: ${duplicate.orderItemId}).`);
    }

    safeUpdates['Part No'] = updates.partNo.trim();
    safeUpdates['Description'] = inventoryPart.description || '';
    safeUpdates['HSN Code'] = inventoryPart.hsnCode || '';
    safeUpdates['UOM'] = inventoryPart.uom || '';
    safeUpdates['Availability'] = inventoryPart.calc?.stockStatus || '';
  }

  if (updates.requiredQty !== undefined) {
    safeUpdates['Required Qty'] = newRequiredQty;
    safeUpdates['Ordered Qty'] = newRequiredQty;
  }

  if (Object.keys(safeUpdates).length === 0) {
    return { success: true, updated: 0, orderItemId };
  }

  await updateRow(SHEET_NAMES.ORDER_ITEMS, rowIndex, safeUpdates, {
    expectedIdColumn: 'Order Item ID',
    expectedId: orderItemId,
  });

  // Run stock check to recalculate Available/Reserved/Short
  try {
    await checkOrderStock(orderId, user);
  } catch (err) {
    console.warn(`[orders] Auto stock check failed after updating item: ${err.message}`);
  }

  logActivity({
    type: 'Order Item Updated',
    user,
    message: `Updated Order Item ${orderItemId} in Order ${orderId}`,
    meta: { entityType: 'Order Items', department: 'Orders', entityId: orderItemId, orderId },
  });

  return { success: true, updated: 1, orderItemId };
}

/**
 * Deletes an Order Item from an order.
 * Does NOT delete associated Material Requests (preserves MR records).
 * After deleting, runs stock check to recalculate order-level values.
 */
export async function deleteOrderItem(orderId, orderItemId, user = 'System') {
  await rejectManagedOrderMutation(orderId);
  if (!orderId || !orderItemId) {
    throw new Error('orderId and orderItemId are required.');
  }

  // Terminal-order protection (Cancelled / Delivered / Closed)
  {
    const orders = await getOrders();
    const order = orders.find((o) => o.orderId === orderId);
    assertItemsEditable(order);
  }

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });

  let rowIndex = -1;
  let deletedPartNo = '';
  let currentItem = null;
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Order Item ID']) === orderItemId &&
        parseText(rowObj['Order ID']) === orderId) {
      rowIndex = i;
      deletedPartNo = parseText(rowObj['Part No']);
      currentItem = rowObj;
      break;
    }
  }

  if (rowIndex === -1 || !currentItem) {
    throw new Error('Order Item not found.');
  }

  // Transaction history restriction: Do not allow deletion if invoiced, dispatched, or delivered
  const itemInvoiced = parseNumberOrZero(currentItem['Invoiced Qty']);
  const itemDispatched = parseNumberOrZero(currentItem['Dispatched Qty']);
  const itemDelivered = parseNumberOrZero(currentItem['Delivered Qty']);

  if (itemInvoiced > 0 || itemDispatched > 0 || itemDelivered > 0) {
    const reasons = [];
    if (itemInvoiced > 0) reasons.push(`${itemInvoiced} invoiced`);
    if (itemDispatched > 0) reasons.push(`${itemDispatched} dispatched`);
    if (itemDelivered > 0) reasons.push(`${itemDelivered} delivered`);
    throw new Error(`Cannot delete Part "${deletedPartNo}": ${reasons.join(', ')}. Existing transaction history must be preserved.`);
  }

  // Clear the row by writing empty values to all columns
  const emptyValues = {};
  headerIndex.forEach(({ original }) => {
    emptyValues[original] = '';
  });
  await updateRow(SHEET_NAMES.ORDER_ITEMS, rowIndex, emptyValues);

  // Run stock check to recalculate after deletion
  try {
    await checkOrderStock(orderId, user);
  } catch (err) {
    console.warn(`[orders] Auto stock check failed after deleting item: ${err.message}`);
  }

  logActivity({
    type: 'Order Item Deleted',
    user,
    message: `Deleted Part ${deletedPartNo} (Item: ${orderItemId}) from Order ${orderId}`,
    meta: { entityType: 'Order Items', department: 'Orders', entityId: orderItemId, orderId },
  });

  return { success: true, deleted: 1, orderItemId, partNo: deletedPartNo };
}

/**
 * Submits selected items of an order to the "Order to Company" workflow.
 * Updates item-level status in Order_Items sheet without changing the parent order's lifecycle status.
 */
export async function submitOrderItemsToCompany({ orderId, itemIds = [], user = 'System' } = {}) {
  if (!orderId || !Array.isArray(itemIds) || !itemIds.length) throw new Error('Order and exact item IDs required');
  const { readTransaction } = await import('../fulfillment/service.js');
  const tx = await readTransaction();
  const order = tx.db.Orders.find(r => r['Order ID'] === orderId);
  if (!order || ['Delivered', 'Cancelled', 'Closed'].includes(order['Order Status'])) throw new Error('Active order required');
  const items = tx.db.Order_Items.filter(i => i['Order ID'] === orderId && itemIds.includes(i['Order Item ID']));
  if (items.length !== new Set(itemIds).size) throw new Error('Invalid Order Item ID');
  const mrs = tx.db.Material_Requests.filter(r => r['Order ID'] === orderId && !['Cancelled', 'Completed'].includes(r.Status));
  const ops = [], now = new Date().toISOString();
  for (const i of items) {
    const arranged = mrs.map(r => { try { return Number(JSON.parse(r['Item Arrangement Data'] || '{}')[i['Order Item ID']]?.arrangedQty) || 0; } catch { return 0; } });
    const qty = Math.max(0, ...arranged), shortage = Number(i['Short Qty']) || 0;
    if (!(qty > 0 && shortage > 0)) throw new Error('Record an arranged quantity for each selected shortage first');
    ops.push({ sheet: 'Order_Items', index: i._index, values: { 'Item Status': qty >= shortage ? 'Order to Company' : 'Material Required', 'Order to Company Status': qty >= shortage ? 'Order to Company' : 'Partially Arranged', 'Order to Company Date': now.slice(0, 10) } });
  }
  ops.push({ sheet: 'Activity_Log', values: { 'Activity ID': 'OTC-' + crypto.randomUUID(), 'Order ID': orderId, 'Entity Type': 'Order Items', Action: 'Order to Company Submitted', 'Performed By': user, Timestamp: now, Remark: items.map(i => i['Order Item ID']).join(', ') } });
  await tx.commit(ops);
  return { success: true, orderId, submittedCount: items.length, updatedItemIds: items.map(i => i['Order Item ID']), message: 'Arranged quantities submitted to Company.' };
}
