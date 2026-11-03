import { getRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { stageForStatus } from '@/lib/orders/orderLifecycle';
import { parseIntSafe } from '@/lib/apiHelpers';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function serializeOrder(row) {
  const orderStatus = parseText(row['Order Status']) || 'Processing';
  return {
    orderId: parseText(row['Order ID']),
    orderNumber: parseText(row['Order Number']),
    customerId: parseText(row['Customer ID']),
    customerName: parseText(row['Customer Name']),
    orderDate: normalizeExcelDate(row['Order Date']) || parseText(row['Order Date']) || '',
    salesPerson: parseText(row['Sales Person']),
    division: parseText(row['Division']),
    orderValue: parseNumberOrZero(row['Order Value']),
    totalOrderAmount: parseNumberOrZero(row['Total Order Amount']),
    orderStatus,
    // Derived from the master status — not a second vocabulary.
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
    itemStatus: parseText(row['Item Status']) || '',
    shortQty: parseNumberOrZero(row['Short Qty']),
  };
}

function serializeMR(row) {
  return {
    mrId: parseText(row['Material Request ID']),
    orderId: parseText(row['Order ID']),
    status: parseText(row['Status']) || 'Pending',
  };
}

function serializeInvoice(row) {
  return {
    invoiceId: parseText(row['Invoice ID']),
    orderId: parseText(row['Order ID']),
    totalInvoiceAmount: parseNumberOrZero(row['Total Invoice Amount']),
    invoiceStatus: parseText(row['Invoice Status']) || 'Draft',
  };
}

function serializePayment(row) {
  return {
    paymentId: parseText(row['Payment ID']),
    invoiceId: parseText(row['Invoice ID']),
    paymentAmount: parseNumberOrZero(row['Payment Amount']),
    paymentStatus: parseText(row['Payment Status']) || 'Pending',
  };
}

function serializeDispatch(row) {
  return {
    dispatchId: parseText(row['Dispatch ID']),
    orderId: parseText(row['Order ID']),
    dispatchStatus: parseText(row['Dispatch Status']) || 'Pending',
  };
}

function serializeDelivery(row) {
  return {
    deliveryId: parseText(row['Delivery ID']),
    orderId: parseText(row['Order ID']),
    dispatchId: parseText(row['Dispatch ID']),
    deliveryStatus: parseText(row['Delivery Status']) || 'Pending',
  };
}

/**
 * Terminal master statuses — orders in these states are excluded from active
 * (pending / ready / required / dispatch) metrics, matching the existing
 * metric calculations.
 */
function isClosedOrCancelled(status) {
  const s = String(status || '').toLowerCase();
  return s === 'closed' || s === 'cancelled';
}

function isDeliveredOrVerified(status) {
  const s = String(status || '').toLowerCase();
  return s === 'completed' || s === 'verified';
}

/**
 * Resolves the effective dateFrom / dateTo.
 * - Custom Date (or explicit dates provided): use the provided values.
 * - Any preset range: compute the dates in UTC to avoid timezone off-by-one.
 * Dates are ISO YYYY-MM-DD strings compared inclusively.
 */
function computePresetDates(dateRange) {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth(); // 0-indexed
  const date = now.getUTCDate();
  const weekday = now.getUTCDay(); // 0 = Sunday .. 6 = Saturday

  const toISO = (d) => {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
  };

  const startOfDay = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

  let from = null;
  let to = null;

  switch (dateRange) {
    case 'Today': {
      const d = startOfDay(now);
      from = toISO(d);
      to = toISO(d);
      break;
    }
    case 'This Week': {
      // Current calendar week, Monday to Sunday.
      const daysSinceMonday = (weekday + 6) % 7;
      const monday = new Date(Date.UTC(year, month, date - daysSinceMonday));
      const sunday = new Date(Date.UTC(year, month, date + (6 - daysSinceMonday)));
      from = toISO(monday);
      to = toISO(sunday);
      break;
    }
    case 'This Month': {
      from = toISO(new Date(Date.UTC(year, month, 1)));
      const lastDay = new Date(Date.UTC(year, month + 1, 0));
      to = toISO(lastDay);
      break;
    }
    case 'This Year': {
      from = toISO(new Date(Date.UTC(year, 0, 1)));
      to = toISO(new Date(Date.UTC(year, 11, 31)));
      break;
    }
    case 'Last Month': {
      const prevMonth = month === 0 ? 11 : month - 1;
      const prevYear = month === 0 ? year - 1 : year;
      from = toISO(new Date(Date.UTC(prevYear, prevMonth, 1)));
      const lastDay = new Date(Date.UTC(prevYear, prevMonth + 1, 0));
      to = toISO(lastDay);
      break;
    }
    case 'Last Year': {
      const ly = year - 1;
      from = toISO(new Date(Date.UTC(ly, 0, 1)));
      to = toISO(new Date(Date.UTC(ly, 11, 31)));
      break;
    }
    case 'Custom Date':
    default:
      from = null;
      to = null;
      break;
  }

  return { from, to };
}

function resolveDateRange(dateRange, dateFrom, dateTo) {
  // When explicit dates are provided (Custom Date or frontend-computed preset)
  // they take precedence. Otherwise compute from the preset.
  if (dateFrom || dateTo) {
    return { dateFrom: dateFrom || null, dateTo: dateTo || null };
  }
  const preset = computePresetDates(dateRange || 'This Month');
  return { dateFrom: preset.from, dateTo: preset.to };
}

function matchesFilters(order, filters) {
  if (!filters) return true;

  if (filters.customer) {
    const term = String(filters.customer).trim().toLowerCase();
    if (term) {
      const name = String(order.customerName || '').toLowerCase();
      const id = String(order.customerId || '').toLowerCase();
      if (!name.includes(term) && !id.includes(term)) {
        return false;
      }
    }
  }

  if (filters.division && order.division !== filters.division) {
    return false;
  }

  if (filters.salesPerson && order.salesPerson !== filters.salesPerson) {
    return false;
  }

  if (filters.orderStatus && order.orderStatus.toLowerCase() !== filters.orderStatus.toLowerCase()) {
    return false;
  }

  if (filters.priority && order.priority !== filters.priority) {
    return false;
  }

  if (filters.dateFrom && order.orderDate && order.orderDate < filters.dateFrom) {
    return false;
  }

  if (filters.dateTo && order.orderDate && order.orderDate > filters.dateTo) {
    return false;
  }

  return true;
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

function orderReadyForBilling(order, itemsByOrder) {
  if (isClosedOrCancelled(order.orderStatus)) return false;
  const orderItems = itemsByOrder.get(order.orderId) || [];
  return orderItems.length > 0 && orderItems.every((i) => i.itemStatus === 'Ready');
}

function orderMaterialRequired(order, itemsByOrder) {
  if (isClosedOrCancelled(order.orderStatus)) return false;
  const orderItems = itemsByOrder.get(order.orderId) || [];
  return orderItems.some((i) => i.itemStatus !== 'Ready');
}

function orderReadyForDispatch(order, dispatchesByOrder) {
  if (isClosedOrCancelled(order.orderStatus)) return false;
  return !(dispatchesByOrder.get(order.orderId) || []).length;
}

/**
 * Returns the detail records for a given dashboard card metric, computed from
 * the already customer/date filtered data so the card count matches the record
 * count exactly.
 */
function getCardRecords(cardType, orders, items, mrs, invoices, dispatches, deliveries) {
  const itemsByOrder = groupBy(items, 'orderId');
  const dispatchesByOrder = groupBy(dispatches, 'orderId');
  const deliveriesByOrder = groupBy(deliveries, 'orderId');

  switch (cardType) {
    case 'totalOrders':
      return [...orders];
    case 'pendingOrders':
      return orders.filter((o) => !isClosedOrCancelled(o.orderStatus));
    case 'ordersReadyForBilling':
      return orders.filter((o) => orderReadyForBilling(o, itemsByOrder));
    case 'materialRequired':
      return orders.filter((o) => orderMaterialRequired(o, itemsByOrder));
    case 'pendingMRs':
      return mrs.filter((m) => m.status !== 'Completed' && m.status !== 'Cancelled');
    case 'pendingInvoices':
      return invoices.filter((i) => i.invoiceStatus !== 'Paid' && i.invoiceStatus !== 'Cancelled');
    case 'outstandingPayments':
      // Invoices that are not yet paid/cleared (contribute to outstanding).
      return invoices.filter((i) => i.invoiceStatus !== 'Paid' && i.invoiceStatus !== 'Cancelled');
    case 'readyForDispatch':
      return orders.filter((o) => orderReadyForDispatch(o, dispatchesByOrder));
    case 'dispatchedOrders': {
      const done = new Set(
        dispatches
          .filter((d) => d.dispatchStatus === 'Completed')
          .map((d) => d.orderId)
      );
      return orders.filter((o) => done.has(o.orderId));
    }
    case 'deliveredOrders': {
      const done = new Set(
        deliveries
          .filter((d) => isDeliveredOrVerified(d.deliveryStatus))
          .map((d) => d.orderId)
      );
      return orders.filter((o) => done.has(o.orderId));
    }
    case 'pendingDeliveries':
      return deliveries.filter(
        (d) =>
          d.deliveryStatus !== 'Completed' &&
          d.deliveryStatus !== 'Verified' &&
          d.deliveryStatus !== 'Cancelled'
      );
    case 'closedOrders':
      return orders.filter((o) => o.orderStatus === 'Closed');
    case 'totalOrderValue':
      return [...orders];
    default:
      return [...orders];
  }
}

export async function getOTDDashboard(filters = {}) {
  const {
    customer,
    division,
    salesPerson,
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
    itemRows,
    mrRows,
    invoiceRows,
    paymentRows,
    dispatchRows,
    deliveryRows,
  ] = await Promise.all([
    getRows(SHEET_NAMES.ORDERS),
    getRows(SHEET_NAMES.ORDER_ITEMS),
    getRows(SHEET_NAMES.MATERIAL_REQUESTS),
    getRows(SHEET_NAMES.INVOICES),
    getRows(SHEET_NAMES.PAYMENTS),
    getRows(SHEET_NAMES.DISPATCH),
    getRows(SHEET_NAMES.DELIVERY),
  ]);

  const orders = orderRows
    .filter((r) => String(r['Order ID'] || '').trim() !== '')
    .map(serializeOrder);

  const filterParams = { customer, division, salesPerson, orderStatus, priority, dateFrom, dateTo };
  const filteredOrders = orders.filter((o) => matchesFilters(o, filterParams));
  const filteredOrderIds = new Set(filteredOrders.map((o) => o.orderId));

  const items = itemRows
    .filter((r) => String(r['Order Item ID'] || '').trim() !== '')
    .map(serializeOrderItem);

  const filteredItems = items.filter((i) => filteredOrderIds.has(i.orderId));

  const mrs = mrRows
    .filter((r) => String(r['Material Request ID'] || '').trim() !== '')
    .map(serializeMR);

  const filteredMRs = mrs.filter((m) => filteredOrderIds.has(m.orderId));

  const invoices = invoiceRows
    .filter((r) => String(r['Invoice ID'] || '').trim() !== '')
    .map(serializeInvoice);

  const filteredInvoices = invoices.filter((i) => filteredOrderIds.has(i.orderId));

  const payments = paymentRows
    .filter((r) => String(r['Payment ID'] || '').trim() !== '')
    .map(serializePayment);

  const invoiceIdMap = new Set(filteredInvoices.map((i) => i.invoiceId));
  const filteredPayments = payments.filter((p) => invoiceIdMap.has(p.invoiceId));

  const dispatches = dispatchRows
    .filter((r) => String(r['Dispatch ID'] || '').trim() !== '')
    .map(serializeDispatch);

  const filteredDispatches = dispatches.filter((d) => filteredOrderIds.has(d.orderId));

  const deliveries = deliveryRows
    .filter((r) => String(r['Delivery ID'] || '').trim() !== '')
    .map(serializeDelivery);

  const filteredDeliveries = deliveries.filter((d) => filteredOrderIds.has(d.orderId));

  // ---------------- Dashboard metrics (respect customer + date range) ----------------
  const totalOrders = filteredOrders.length;

  const pendingOrders = filteredOrders.filter((o) => !isClosedOrCancelled(o.orderStatus)).length;

  const ordersReadyForBilling = filteredOrders.filter((o) => orderReadyForBilling(o, groupBy(items, 'orderId'))).length;

  const materialRequired = filteredOrders.filter((o) => orderMaterialRequired(o, groupBy(items, 'orderId'))).length;

  const pendingMRs = filteredMRs.filter((m) => m.status !== 'Completed' && m.status !== 'Cancelled').length;

  const pendingInvoices = filteredInvoices.filter((i) => i.invoiceStatus !== 'Paid' && i.invoiceStatus !== 'Cancelled').length;

  const totalInvoiceAmount = filteredInvoices.reduce((sum, i) => sum + i.totalInvoiceAmount, 0);
  const totalPaidAmount = filteredPayments
    .filter((p) => p.paymentStatus === 'Verified' || p.paymentStatus === 'Cleared')
    .reduce((sum, p) => sum + p.paymentAmount, 0);
  const outstandingPayments = Math.max(totalInvoiceAmount - totalPaidAmount, 0);

  const readyForDispatch = filteredOrders.filter((o) => orderReadyForDispatch(o, groupBy(dispatches, 'orderId'))).length;

  const dispatchedOrders = new Set(
    filteredDispatches
      .filter((d) => d.dispatchStatus === 'Completed')
      .map((d) => d.orderId)
  ).size;

  const pendingDeliveries = filteredDeliveries.filter(
    (d) =>
      d.deliveryStatus !== 'Completed' &&
      d.deliveryStatus !== 'Verified' &&
      d.deliveryStatus !== 'Cancelled'
  ).length;

  const deliveredOrders = new Set(
    filteredDeliveries
      .filter((d) => isDeliveredOrVerified(d.deliveryStatus))
      .map((d) => d.orderId)
  ).size;

  const closedOrders = filteredOrders.filter((o) => o.orderStatus === 'Closed').length;

  const kpis = {
    totalOrders,
    pendingOrders,
    ordersReadyForBilling,
    materialRequired,
    pendingMRs,
    pendingInvoices,
    outstandingPayments,
    readyForDispatch,
    dispatchedOrders,
    pendingDeliveries,
    deliveredOrders,
    closedOrders,
  };

  const workflowSummary = {
    totalOrderValue: filteredOrders.reduce((sum, o) => sum + o.totalOrderAmount, 0),
    totalInvoiceValue: totalInvoiceAmount,
    totalPaidValue: totalPaidAmount,
    totalOutstanding: outstandingPayments,
    ordersByStatus: {},
    ordersByStage: {},
    ordersByPriority: {},
  };

  for (const order of filteredOrders) {
    workflowSummary.ordersByStatus[order.orderStatus] = (workflowSummary.ordersByStatus[order.orderStatus] || 0) + 1;
    workflowSummary.ordersByStage[order.currentStage] = (workflowSummary.ordersByStage[order.currentStage] || 0) + 1;
    if (order.priority) {
      workflowSummary.ordersByPriority[order.priority] = (workflowSummary.ordersByPriority[order.priority] || 0) + 1;
    }
  }

  const customers = [...new Set(filteredOrders.map((o) => o.customerName).filter(Boolean))];
  const divisions = [...new Set(filteredOrders.map((o) => o.division).filter(Boolean))];
  const salesPersons = [...new Set(filteredOrders.map((o) => o.salesPerson).filter(Boolean))];
  const priorities = [...new Set(filteredOrders.map((o) => o.priority).filter(Boolean))];

  // ---------------- Card detail records + pagination (filter BEFORE paginate) ----------------
  let records = [];
  let total = 0;
  let pagination = null;

  if (cardType) {
    const allRecords = getCardRecords(
      cardType,
      filteredOrders,
      filteredItems,
      filteredMRs,
      filteredInvoices,
      filteredDispatches,
      filteredDeliveries
    );

    total = allRecords.length;

    const safeLimit = Math.min(Math.max(parseIntSafe(limit, DEFAULT_LIMIT), 1), MAX_LIMIT);
    const safePage = Math.max(parseIntSafe(page, 1), 1);
    const totalPages = Math.max(1, Math.ceil(total / safeLimit));
    const clampedPage = Math.min(safePage, totalPages);
    const start = (clampedPage - 1) * safeLimit;

    records = allRecords.slice(start, start + safeLimit);
    pagination = {
      page: clampedPage,
      limit: safeLimit,
      total,
      totalPages,
      hasNextPage: clampedPage < totalPages,
      hasPreviousPage: clampedPage > 1,
    };
  }

  return {
    kpis,
    workflowSummary,
    filterOptions: { customers, divisions, salesPersons, priorities },
    records,
    total,
    pagination,
    selectedCard: cardType || null,
    dateFrom,
    dateTo,
  };
}
