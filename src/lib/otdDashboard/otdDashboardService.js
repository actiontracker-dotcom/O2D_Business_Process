import { getRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import {
  parseNumberOrZero,
  parseText,
  normalizeExcelDate,
} from '@/lib/googleSheets/sheetHelpers';
import { stageForStatus } from '@/lib/orders/orderLifecycle';
import { parseIntSafe } from '@/lib/apiHelpers';
import { resolveDateRange, isDateInRange } from '@/lib/utils/datePresets';
import {
  computeAverageDailyDispatch,
  computePendingDemandByPart,
  computeTopProductsByOrderQty,
  computeTopCustomersByDivision,
  computeDeliveryTimeliness,
  computeOnTimeDeliverySummary,
  extractExpectedDeliveryDateRaw,
  partitionDashboardOrderBuckets,
} from './analytics.mjs';
import { parseTransporter } from '@/lib/dispatch/transportMeta.mjs';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const DATE_BASIS = {
  orders: 'Order Date',
  orderLifecycle: 'Order Date',
  materialRequests: 'Request Date',
  invoices: 'Invoice Date',
  payments: 'Payment Date',
  dispatch: 'Dispatch Date',
  delivery: 'Delivery Date',
};

import {
  ACTIVE_PIPELINE_STAGES,
  PIPELINE_STAGE_LABELS,
  computeInvoiceBalances,
  computePipeline,
  isPendingMR,
  isVerifiedPayment,
  orderHasCompletedDelivery,
  roundMoney,
  sumVerifiedPayments,
} from './otdMetrics.mjs';

function serializeOrder(row) {
  const orderStatus = parseText(row['Order Status']) || 'Processing';
  return {
    orderId: parseText(row['Order ID']),
    quotationNo: parseText(row['Quotation No']),
    fulfillmentMode: parseText(row['Fulfillment Mode']),
    accounts: JSON.parse(row['Accounts Record'] || 'null'),
    accountsApprovalScope: parseText(row['Accounts Approval Scope']),
    orderNumber: parseText(row['Order Number']) || parseText(row['Customer PO No']) || parseText(row['Order ID']) || '',
    customerId: parseText(row['Customer ID']),
    customerName: parseText(row['Customer Name']),
    orderDate: normalizeExcelDate(row['Order Date']) || parseText(row['Order Date']) || '',
    orderDateRaw: parseText(row['Order Date']),
    salesPerson: parseText(row['Sales Person']),
    division: parseText(row['Division']),
    orderValue: parseNumberOrZero(row['Order Value']),
    totalOrderAmount: parseNumberOrZero(row['Total Order Amount']),
    orderStatus,
    currentStage: stageForStatus(orderStatus),
    priority: parseText(row['Priority']),
    expectedDeliveryDate: normalizeExcelDate(row['Expected Delivery Date']) || parseText(row['Expected Delivery Date']) || '',
  };
}

function serializeOrderItem(row) {
  return {
    orderItemId: parseText(row['Order Item ID']),
    orderId: parseText(row['Order ID']),
    partNo: parseText(row['Part No']),
    description: parseText(row['Description']),
    itemStatus: parseText(row['Item Status']) || '',
    orderedQty: parseNumberOrZero(row['Ordered Qty']),
    requiredQty: parseNumberOrZero(row['Required Qty']),
    invoicedQty: parseNumberOrZero(row['Invoiced Qty']),
    dispatchedQty: parseNumberOrZero(row['Dispatched Qty']),
    deliveredQty: parseNumberOrZero(row['Delivered Qty']),
    unitPrice: parseNumberOrZero(row['Unit Price']),
    totalAmount: parseNumberOrZero(row['Total Amount']),
    shortQty: parseNumberOrZero(row['Short Qty']),
  };
}

function serializeInvoiceItem(row) {
  return {
    invoiceItemId: parseText(row['Invoice Item ID']),
    invoiceId: parseText(row['Invoice ID']),
    orderItemId: parseText(row['Order Item ID']),
    partNo: parseText(row['Part No']),
    quantity: parseNumberOrZero(row['Quantity']),
  };
}

function serializeDispatchItem(row) {
  return {
    dispatchItemId: parseText(row['Dispatch Item ID']),
    dispatchId: parseText(row['Dispatch ID']),
    invoiceId: parseText(row['Invoice ID']),
    invoiceItemId: parseText(row['Invoice Item ID']),
    orderId: parseText(row['Order ID']),
    orderItemId: parseText(row['Order Item ID']),
    partNo: parseText(row['Part No']),
    dispatchedQty: parseNumberOrZero(row['Dispatched Qty']),
    status: parseText(row['Status']) || 'Completed',
  };
}

function serializeMR(row) {
  return {
    mrId: parseText(row['Material Request ID']),
    orderId: parseText(row['Order ID']),
    requestDate: normalizeExcelDate(row['Request Date']) || parseText(row['Request Date']) || '',
    requestDateRaw: parseText(row['Request Date']),
    status: parseText(row['Status']) || 'Pending',
  };
}

function serializeInvoice(row) {
  return {
    invoiceId: parseText(row['Invoice ID']),
    invoiceNumber: parseText(row['Invoice Number']),
    orderId: parseText(row['Order ID']),
    invoiceDate: normalizeExcelDate(row['Invoice Date']) || parseText(row['Invoice Date']) || '',
    invoiceDateRaw: parseText(row['Invoice Date']),
    totalInvoiceAmount: parseNumberOrZero(row['Total Invoice Amount']),
    invoiceStatus: parseText(row['Invoice Status']) || 'Draft',
  };
}

function serializePayment(row) {
  return {
    paymentId: parseText(row['Payment ID']),
    invoiceId: parseText(row['Invoice ID']),
    orderId: parseText(row['Order ID']),
    paymentAmount: parseNumberOrZero(row['Payment Amount']),
    paymentDate: normalizeExcelDate(row['Payment Date']) || parseText(row['Payment Date']) || '',
    paymentDateRaw: parseText(row['Payment Date']),
    verificationDate: normalizeExcelDate(row['Verification Date']) || parseText(row['Verification Date']) || '',
    paymentStatus: parseText(row['Payment Status']) || 'Pending',
  };
}

function serializeDispatch(row) {
  return {
    dispatchId: parseText(row['Dispatch ID']),
    orderId: parseText(row['Order ID']),
    invoiceId: parseText(row['Invoice ID']),
    dispatchDate: normalizeExcelDate(row['Dispatch Date']) || parseText(row['Dispatch Date']) || '',
    dispatchDateRaw: parseText(row['Dispatch Date']),
    dispatchQty: parseNumberOrZero(row['Dispatch Qty']),
    dispatchStatus: parseText(row['Dispatch Status']) || 'Pending',
    transporter: parseTransporter(row['Transporter']).name,
  };
}

function serializeDelivery(row) {
  return {
    deliveryId: parseText(row['Delivery ID']),
    orderId: parseText(row['Order ID']),
    dispatchId: parseText(row['Dispatch ID']),
    deliveryDate: normalizeExcelDate(row['Delivery Date']) || parseText(row['Delivery Date']) || '',
    deliveryDateRaw: parseText(row['Delivery Date']),
    deliveryStatus: parseText(row['Delivery Status']) || 'Pending',
  };
}

function matchesDimensionFilters(order, filters) {
  if (!filters) return true;

  if (filters.search) {
    const tokens = String(filters.search).trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length > 0) {
      const searchable = [
        order.orderId,
        order.orderNumber,
        order.quotationNo,
        order.customerName,
        order.customerId,
        order.salesPerson,
        order.division,
        order.orderStatus,
        order.priority,
        order.orderDate,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!tokens.every((token) => searchable.includes(token))) return false;
    }
  }

  if (filters.customer) {
    const term = String(filters.customer).trim().toLowerCase();
    if (term) {
      const name = String(order.customerName || '').trim().toLowerCase();
      const id = String(order.customerId || '').trim().toLowerCase();
      if (name !== term && id !== term) {
        return false;
      }
    }
  }

  if (filters.salesPerson) {
    const sp = String(filters.salesPerson).trim().toLowerCase();
    if (String(order.salesPerson || '').trim().toLowerCase() !== sp) {
      return false;
    }
  }

  if (filters.division) {
    const div = String(filters.division).trim().toLowerCase();
    if (String(order.division || '').trim().toLowerCase() !== div) {
      return false;
    }
  }

  if (filters.orderStatus) {
    const st = String(filters.orderStatus).trim().toLowerCase();
    if (String(order.orderStatus || '').trim().toLowerCase() !== st) {
      return false;
    }
  }

  if (filters.priority) {
    const pr = String(filters.priority).trim().toLowerCase();
    if (String(order.priority || '').trim().toLowerCase() !== pr) {
      return false;
    }
  }

  return true;
}

function matchesOrderDateFilter(order, dateFrom, dateTo) {
  if (!dateFrom && !dateTo) return true;
  return isDateInRange(order.orderDate, dateFrom, dateTo);
}

function groupBy(array, key) {
  const map = new Map();
  for (const item of array) {
    const k = item[key];
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(item);
  }
  return map;
}

function attachOrderContext(records, orderMap) {
  return records.map((record) => {
    const parent = orderMap.get(record.orderId);
    return {
      ...record,
      orderDate: parent ? parent.orderDate : record.orderDate || '',
      orderNumber: parent ? parent.orderNumber : record.orderNumber || '',
      customerName: parent ? parent.customerName : record.customerName || '',
      salesPerson: parent ? parent.salesPerson : record.salesPerson || '',
      division: parent ? parent.division : record.division || '',
      priority: parent ? parent.priority : record.priority || '',
    };
  });
}

function buildContextByOrder(orders, itemsByOrder, mrsByOrder, invoicesByOrder, dispatchesByOrder, deliveriesByOrder) {
  const context = {};
  for (const order of orders) {
    context[order.orderId] = {
      items: itemsByOrder.get(order.orderId) || [],
      mrs: mrsByOrder.get(order.orderId) || [],
      invoices: invoicesByOrder.get(order.orderId) || [],
      dispatches: dispatchesByOrder.get(order.orderId) || [],
      deliveries: deliveriesByOrder.get(order.orderId) || [],
    };
  }
  return context;
}

function getCardRecords(cardType, {
  orderCohort,
  cohortInvoices = [],
  cohortPayments = [],
  cohortDispatches = [],
  cohortDeliveries = [],
  cohortMRs = [],
  pipelineAssignments,
}) {
  const inStage = (stage) =>
    orderCohort.filter((order) => pipelineAssignments.get(order.orderId) === stage);

  switch (cardType) {
    case 'totalOrders':
      return [...orderCohort];
    case 'pendingOrders':
      return orderCohort.filter((order) =>
        ['Processing', 'Material Required', 'Accounts', 'Invoice', 'Payment', 'Dispatch', 'Delivery'].includes(
          pipelineAssignments.get(order.orderId)
        )
      );
    case 'processing':
      return inStage('Processing');
    case 'materialRequired':
    case 'pendingMRs': {
      const mrOrders = inStage('Material Required');
      const orderIds = new Set(mrOrders.map((o) => o.orderId));
      const reqs = cohortMRs.filter((m) => orderIds.has(m.orderId));
      return reqs.length > 0 ? reqs : mrOrders;
    }
    case 'accounts': return inStage('Accounts');
    case 'invoice':
    case 'pendingInvoices': {
      const invOrders = inStage('Invoice');
      const orderIds = new Set(invOrders.map((o) => o.orderId));
      const invs = cohortInvoices.filter((i) => orderIds.has(i.orderId));
      return invs.length > 0 ? invs : invOrders;
    }
    case 'payment':
    case 'outstandingPayments': {
      const payOrders = inStage('Payment');
      const orderIds = new Set(payOrders.map((o) => o.orderId));
      const pays = cohortPayments.filter((p) => orderIds.has(p.orderId));
      return pays.length > 0 ? pays : payOrders;
    }
    case 'dispatch':
    case 'readyForDispatch':
    case 'dispatchedOrders': {
      const dispOrders = inStage('Dispatch');
      const orderIds = new Set(dispOrders.map((o) => o.orderId));
      const disps = cohortDispatches.filter((d) => orderIds.has(d.orderId));
      return disps.length > 0 ? disps : dispOrders;
    }
    case 'delivery':
    case 'pendingDeliveries': {
      const delOrders = inStage('Delivery');
      const orderIds = new Set(delOrders.map((o) => o.orderId));
      const dels = cohortDeliveries.filter((d) => orderIds.has(d.orderId));
      return dels.length > 0 ? dels : delOrders;
    }
    case 'delivered':
    case 'deliveredOrders':
      return cohortDeliveries.filter((d) => {
        const st = String(d.deliveryStatus || d['Delivery Status'] || '').trim().toLowerCase();
        return st === 'completed' || st === 'delivered' || st === 'verified';
      });
    case 'closed':
    case 'closedOrders':
      return [...inStage('Closed'), ...inStage('Cancelled')];
    case 'totalOrderValue':
      return [...orderCohort];
    default:
      return [...orderCohort];
  }
}

export async function getOTDDashboard(filters = {}) {
  const {
    search,
    customer,
    salesPerson,
    division,
    orderStatus,
    priority,
    dateFrom: fDateFrom,
    dateTo: fDateTo,
    dateRange,
    cardType,
    page,
    limit,
  } = filters;

  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);

  const [
    orderRows,
    customerRows,
    itemRows,
    mrRows,
    invoiceRows,
    invoiceItemRows,
    paymentRows,
    dispatchRows,
    dispatchItemRows,
    deliveryRows,
  ] = await Promise.all([
    getRows(SHEET_NAMES.ORDERS),
    getRows(SHEET_NAMES.CUSTOMERS).catch(() => []),
    getRows(SHEET_NAMES.ORDER_ITEMS),
    getRows(SHEET_NAMES.MATERIAL_REQUESTS),
    getRows(SHEET_NAMES.INVOICES),
    getRows(SHEET_NAMES.INVOICE_ITEMS).catch(() => []),
    getRows(SHEET_NAMES.PAYMENTS),
    getRows(SHEET_NAMES.DISPATCH),
    getRows(SHEET_NAMES.DISPATCH_ITEMS).catch(() => []),
    getRows(SHEET_NAMES.DELIVERY),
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
  const getCustomerExpectedDate = (order) => {
    const qNo = String(order.quotationNo || '').trim().toLowerCase();
    const oNo = String(order.orderNumber || '').trim().toLowerCase();
    const cId = String(order.customerId || '').trim().toLowerCase();
    const cName = String(order.customerName || '').trim().toLowerCase();
    return (
      (qNo && customerExpectedByQuote.get(qNo)) ||
      (oNo && customerExpectedByOrderNo.get(oNo)) ||
      (cId && customerExpectedById.get(cId)) ||
      (cName && customerExpectedByName.get(cName)) ||
      ''
    );
  };

  const invoiceItems = invoiceItemRows
    .filter((r) => String(r['Invoice Item ID'] || '').trim() !== '')
    .map(serializeInvoiceItem);
  const dispatchItems = dispatchItemRows
    .filter((r) => String(r['Dispatch Item ID'] || '').trim() !== '')
    .map(serializeDispatchItem);

  const orders = orderRows
    .filter((r) => String(r['Order ID'] || '').trim() !== '')
    .map(serializeOrder);
  const orderMap = new Map(orders.map((order) => [order.orderId, order]));

  const items = itemRows
    .filter((r) => String(r['Order Item ID'] || '').trim() !== '')
    .map(serializeOrderItem);

  const mrs = attachOrderContext(
    mrRows
      .filter((r) => String(r['Material Request ID'] || '').trim() !== '')
      .map(serializeMR),
    orderMap
  );

  const invoices = attachOrderContext(
    invoiceRows
      .filter((r) => String(r['Invoice ID'] || '').trim() !== '')
      .map(serializeInvoice),
    orderMap
  );

  const payments = attachOrderContext(
    paymentRows
      .filter((r) => String(r['Payment ID'] || '').trim() !== '')
      .map(serializePayment),
    orderMap
  );

  const dispatches = attachOrderContext(
    dispatchRows
      .filter((r) => String(r['Dispatch ID'] || '').trim() !== '')
      .map(serializeDispatch),
    orderMap
  );

  const deliveries = attachOrderContext(
    deliveryRows
      .filter((r) => String(r['Delivery ID'] || '').trim() !== '')
      .map(serializeDelivery),
    orderMap
  );

  const filterParams = { search, customer, salesPerson, division, orderStatus, priority };
  const dimensionOrders = orders.filter((order) => matchesDimensionFilters(order, filterParams));

  const orderCohort = dimensionOrders.filter((order) =>
    matchesOrderDateFilter(order, dateFrom, dateTo)
  );
  const orderCohortIds = new Set(orderCohort.map((order) => order.orderId));

  const cohortItems = items.filter((item) => orderCohortIds.has(item.orderId));
  const cohortMRs = mrs.filter((mr) => orderCohortIds.has(mr.orderId));
  const cohortInvoices = invoices.filter((invoice) => orderCohortIds.has(invoice.orderId));
  const cohortPayments = payments.filter(
    (payment) =>
      (payment.orderId && orderCohortIds.has(payment.orderId)) ||
      (payment.invoiceId && cohortInvoices.some((inv) => inv.invoiceId === payment.invoiceId))
  );
  const cohortDispatches = dispatches.filter((dispatch) => orderCohortIds.has(dispatch.orderId));
  const cohortDeliveries = deliveries.filter((delivery) => orderCohortIds.has(delivery.orderId));

  const itemsByOrder = groupBy(cohortItems, 'orderId');
  const mrsByOrder = groupBy(cohortMRs, 'orderId');
  const invoicesByOrder = groupBy(cohortInvoices, 'orderId');
  const dispatchesByOrder = groupBy(cohortDispatches, 'orderId');
  const deliveriesByOrder = groupBy(cohortDeliveries, 'orderId');

  const cohortContextByOrder = buildContextByOrder(
    orderCohort,
    itemsByOrder,
    mrsByOrder,
    invoicesByOrder,
    dispatchesByOrder,
    deliveriesByOrder
  );

  // ---------------- Dashboard metrics ----------------
  const pipeline = computePipeline(orderCohort, cohortContextByOrder);
  const stageCount = (stage) =>
    orderCohort.filter((order) => pipeline.assignments.get(order.orderId) === stage).length;

  const totalOrders = orderCohort.length;
  const processing = stageCount('Processing');
  const materialRequired = stageCount('Material Required');
  const invoice = stageCount('Invoice');
  const payment = stageCount('Payment');
  const dispatch = stageCount('Dispatch');
  const delivery = stageCount('Delivery');
  const delivered = stageCount('Delivered');
  const closed = stageCount('Closed');
  const cancelled = pipeline.cancelled;

  const pendingOrders = processing + materialRequired + stageCount('Accounts') + invoice + payment + dispatch + delivery;

  const kpis = {
    accounts: stageCount('Accounts'),
    pendingVerification: orderCohort.filter(o=>o.orderStatus==='Accounts'&&o.accounts?.status==='Pending Verification').length,
    held: orderCohort.filter(o=>o.orderStatus==='Accounts'&&o.accounts?.status==='On Hold').length,
    awaitingInvoice: orderCohort.filter(o=>o.orderStatus==='Invoice'&&o.accounts?.status==='Approved'&&!o.accounts.invoiceId).length,
    approved: orderCohort.filter(o=>o.orderStatus!=='Cancelled'&&o.accounts?.status==='Approved').length,
    totalOrders,
    pendingOrders,
    processing,
    materialRequired,
    invoice,
    payment,
    dispatch,
    delivery,
    delivered,
    closed,
    cancelled,
  };

  // Custom KPI: Material Available (Not Invoiced)
  // Non-cancelled/non-closed/non-delivered orders with NO active invoice yet and NO stock shortage.
  const activeInvoicesByOrder = new Map();
  for (const inv of cohortInvoices) {
    const invSt = String(inv.invoiceStatus || '').trim().toLowerCase();
    if (invSt === 'cancelled' || invSt === 'canceled') continue;
    if (!activeInvoicesByOrder.has(inv.orderId)) activeInvoicesByOrder.set(inv.orderId, []);
    activeInvoicesByOrder.get(inv.orderId).push(inv);
  }

  const activeDispatchesByOrder = new Map();
  for (const disp of cohortDispatches) {
    const ds = String(disp.dispatchStatus || '').trim().toLowerCase();
    if (ds === 'cancelled' || ds === 'canceled' || ds === 'reversed') continue;
    if (!activeDispatchesByOrder.has(disp.orderId)) activeDispatchesByOrder.set(disp.orderId, []);
    activeDispatchesByOrder.get(disp.orderId).push(disp);
  }

  const activeDeliveriesByOrder = new Map();
  for (const del of cohortDeliveries) {
    const ds = String(del.deliveryStatus || '').trim().toLowerCase();
    if (ds === 'cancelled' || ds === 'canceled') continue;
    if (!activeDeliveriesByOrder.has(del.orderId)) activeDeliveriesByOrder.set(del.orderId, []);
    activeDeliveriesByOrder.get(del.orderId).push(del);
  }

  // Strictly non-overlapping KPI buckets:
  //   1. Total Orders = Total Invoice + Available + Material Required + Closed + Cancelled
  //   2. Total Invoice = Invoiced (Pending Dispatch) + Dispatch & Delivery + Delivered
  // Accounts-pending / On Hold / Rejected orders remain inside Available or Material Required
  // until Accounts approves them and moves them to Invoice.
  const {
    totalInvoicedOrders,
    materialAvailableNotInvoicedOrders,
    materialRequiredNotInvoicedOrders,
    invoicedPendingDispatchOrders,
    dispatchDeliveryOrders,
    deliveredOrders,
    accountsInAvailableCount,
    accountsInMRCount,
    dispatchDeliveryDispatchCount,
    dispatchDeliveryDeliveryCount,
  } = partitionDashboardOrderBuckets({
    orders: orderCohort,
    itemsByOrder,
    activeInvoicesByOrder,
    activeDispatchesByOrder,
    activeDeliveriesByOrder,
    pipelineAssignments: pipeline.assignments,
  });

  const billedOrdersCount = totalInvoicedOrders.filter((o) => activeInvoicesByOrder.has(o.orderId)).length;
  const awaitingBillingCount = totalInvoicedOrders.length - billedOrdersCount;
  const totalInvoicedAmount = roundMoney(
    totalInvoicedOrders.reduce((sum, o) => {
      const invList = activeInvoicesByOrder.get(o.orderId) || [];
      return sum + invList.reduce((s, inv) => s + (Number(inv.totalInvoiceAmount) || 0), 0);
    }, 0)
  );

  kpis.materialAvailableNotInvoiced = materialAvailableNotInvoicedOrders.length;
  kpis.materialRequiredNotInvoiced = materialRequiredNotInvoicedOrders.length;
  kpis.accountsInAvailableCount = accountsInAvailableCount;
  kpis.accountsInMRCount = accountsInMRCount;
  kpis.totalInvoiced = totalInvoicedOrders.length;
  kpis.billedOrdersCount = billedOrdersCount;
  kpis.awaitingBillingCount = awaitingBillingCount;
  kpis.totalInvoicedAmount = totalInvoicedAmount;
  kpis.invoicedPendingDispatch = invoicedPendingDispatchOrders.length;
  kpis.dispatchDelivery = dispatchDeliveryOrders.length;
  kpis.dispatchDeliveryDispatchCount = dispatchDeliveryDispatchCount;
  kpis.dispatchDeliveryDeliveryCount = dispatchDeliveryDeliveryCount;
  kpis.delivered = deliveredOrders.length;

  const pipelineStages = PIPELINE_STAGE_LABELS.map((label) => ({
    label,
    value: pipeline.stages[label] || 0,
  }));

  const invoiceBalance = computeInvoiceBalances(cohortInvoices, payments);

  // ---------------- New Analytics (read-only) ----------------
  // 1. Average Daily Dispatch uses ACTUAL Dispatch Date & quantity within selected date/dimension filters
  const dimensionOrderIds = new Set(dimensionOrders.map((o) => o.orderId));
  const averageDailyDispatch = computeAverageDailyDispatch({
    dispatches: dispatches.filter((d) => dimensionOrderIds.has(d.orderId)),
    dispatchItems,
    ordersById: orderMap,
    dateFrom,
    dateTo,
  });

  // 2. Pending Order Demand by Part Number (respects date + division/dimension filters)
  const pendingDemandByPart = computePendingDemandByPart({
    orders: orderCohort,
    items: cohortItems,
    invoices: cohortInvoices,
    invoiceItems,
    payments: cohortPayments,
  });

  // 3. Top 10 Customers by GST-inclusive Order Value per Division (dynamically discovered)
  const topCustomersByDivision = computeTopCustomersByDivision(orderCohort);

  // 3b. Top 10 Products by Ordered Quantity (respects date + division/dimension filters)
  const topProductsByOrderQty = computeTopProductsByOrderQty({
    orders: orderCohort,
    items: cohortItems,
  });

  // 3c. Minimal read-only Orders snapshot for interactive Target vs Achievement card.
  // Built directly from already-fetched Orders rows (zero extra Google Sheets reads),
  // unfiltered by top-level dashboard date/division so the card's own Day/Month/Year/Custom
  // & Division filters always aggregate the complete authoritative Orders dataset.
  const seenTargetOrderIds = new Set();
  const targetAchievementOrders = [];
  for (const ord of orders) {
    if (!ord.orderId || seenTargetOrderIds.has(ord.orderId)) continue;
    if (String(ord.orderStatus || '').trim().toLowerCase() === 'cancelled') continue;
    seenTargetOrderIds.add(ord.orderId);
    targetAchievementOrders.push({
      orderId: ord.orderId,
      orderNumber: ord.orderNumber || ord.orderId,
      customerName: ord.customerName || '',
      division: ord.division || '',
      orderDate: ord.orderDate || '',
      orderStatus: ord.orderStatus || '',
      totalOrderAmount: roundMoney(ord.totalOrderAmount || ord.orderValue || 0),
    });
  }

  // 4. On-Time Delivery % KPI (uses Customers sheet Expected Delivery Date, falling back to Orders / MR)
  const timelinessList = orderCohort.map((ord) => {
    const customerExp = getCustomerExpectedDate(ord);
    const orderExp = ord.expectedDeliveryDate || '';
    const expectedDeliveryDate = customerExp || orderExp || '';
    const expectedDateSource = customerExp ? 'Customers Sheet' : orderExp ? 'Order' : '';
    const oDeliveries = deliveriesByOrder.get(ord.orderId) || [];
    const verifiedDates = oDeliveries
      .filter((d) => /^(verified|completed|delivered)$/i.test(String(d.deliveryStatus || '').trim()))
      .map((d) => d.deliveryDate)
      .filter(Boolean)
      .sort();
    const actualDeliveryDate = verifiedDates.length ? verifiedDates[verifiedDates.length - 1] : '';
    return computeDeliveryTimeliness({
      orderStatus: ord.orderStatus,
      expectedDeliveryDate,
      actualDeliveryDate,
      expectedDateSource,
    });
  });
  const onTimeDelivery = computeOnTimeDeliverySummary(timelinessList);

  const workflowSummary = {
    totalOrderValue: roundMoney(
      orderCohort.reduce((sum, order) => sum + order.totalOrderAmount, 0)
    ),
    totalInvoiceValue: invoiceBalance.totalInvoiceAmount,
    totalPaidValue: sumVerifiedPayments(cohortPayments),
    totalOutstanding: invoiceBalance.outstandingTotal,
    ordersByStatus: {},
    ordersByStage: {},
    ordersByPriority: {},
    pipeline: {
      stages: pipelineStages,
      totalOrders: pipeline.included,
      downstreamTotal: pipeline.downstreamTotal,
      cancelled: pipeline.cancelled,
      excludedCount: pipeline.unresolved.length,
      excluded: pipeline.unresolved,
      notes: pipeline.notes,
    },
    dateBasis: DATE_BASIS,
  };

  for (const order of orderCohort) {
    workflowSummary.ordersByStatus[order.orderStatus] =
      (workflowSummary.ordersByStatus[order.orderStatus] || 0) + 1;
    workflowSummary.ordersByStage[order.currentStage] =
      (workflowSummary.ordersByStage[order.currentStage] || 0) + 1;
    if (order.priority) {
      workflowSummary.ordersByPriority[order.priority] =
        (workflowSummary.ordersByPriority[order.priority] || 0) + 1;
    }
  }

  // Derive filter dropdown options from the FULL orders dataset so selecting one filter
  // (e.g. Division=PTS) never hides other options from the dropdowns.
  const customers = [...new Set(orders.map((order) => order.customerName).filter(Boolean))].sort();
  const divisions = [...new Set(orders.map((order) => order.division).filter(Boolean))].sort();
  const priorities = [...new Set(orders.map((order) => order.priority).filter(Boolean))].sort();
  const salesPersons = [...new Set(orders.map((order) => order.salesPerson).filter(Boolean))].sort();
  const statuses = [...new Set(orders.map((order) => order.orderStatus).filter(Boolean))].sort();

  const cardOpts = {
    orderCohort,
    cohortInvoices,
    cohortPayments,
    cohortDispatches,
    cohortDeliveries,
    cohortMRs,
    pipelineAssignments: pipeline.assignments,
  };

  const allCardRecords = {
    totalOrders: getCardRecords('totalOrders', cardOpts),
    pendingOrders: getCardRecords('pendingOrders', cardOpts),
    processing: getCardRecords('processing', cardOpts),
    materialAvailableNotInvoiced: materialAvailableNotInvoicedOrders,
    materialRequiredNotInvoiced: materialRequiredNotInvoicedOrders,
    totalInvoiced: totalInvoicedOrders,
    invoicedPendingDispatch: invoicedPendingDispatchOrders,
    dispatchDelivery: dispatchDeliveryOrders,
    materialRequired: getCardRecords('materialRequired', cardOpts),
    accounts: getCardRecords('accounts',cardOpts),
    invoice: getCardRecords('invoice', cardOpts),
    payment: getCardRecords('payment', cardOpts),
    dispatch: getCardRecords('dispatch', cardOpts),
    delivery: getCardRecords('delivery', cardOpts),
    delivered: deliveredOrders,
    closed: getCardRecords('closed', cardOpts),
    totalOrderValue: getCardRecords('totalOrderValue', cardOpts),
  };

  // ---------------- Card detail records + pagination (filter BEFORE paginate) ----------------
  let records = [];
  let total = 0;
  let pagination = null;

  const targetCard = cardType || 'totalOrders';
  let allTargetRecords = allCardRecords[targetCard] || [];

  if (search) {
    const term = String(search).trim().toLowerCase();
    allTargetRecords = allTargetRecords.filter((rec) => {
      const values = Object.values(rec)
        .filter((v) => v !== null && v !== undefined)
        .join(' ')
        .toLowerCase();
      return values.includes(term);
    });
  }

  total = allTargetRecords.length;

  const safeLimit = Math.min(Math.max(parseIntSafe(limit, DEFAULT_LIMIT), 1), MAX_LIMIT);
  const safePage = Math.max(parseIntSafe(page, 1), 1);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const clampedPage = Math.min(safePage, totalPages);
  const start = (clampedPage - 1) * safeLimit;

  records = allTargetRecords.slice(start, start + safeLimit);
  pagination = {
    page: clampedPage,
    limit: safeLimit,
    total,
    totalPages,
    hasNextPage: clampedPage < totalPages,
    hasPreviousPage: clampedPage > 1,
  };

  return {
    kpis,
    workflowSummary,
    analytics: {
      averageDailyDispatch,
      pendingDemandByPart,
      topProductsByOrderQty,
      topCustomersByDivision,
      onTimeDelivery,
      targetAchievementOrders,
    },
    filterOptions: { customers, divisions, priorities, salesPersons, statuses },
    dateBasis: DATE_BASIS,
    allCardRecords,
    records,
    total,
    pagination,
    selectedCard: cardType || null,
    dateFrom,
    dateTo,
  };
}
