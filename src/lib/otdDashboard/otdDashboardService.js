import { getRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import {
  parseNumberOrZero,
  parseText,
  normalizeExcelDate,
} from '@/lib/googleSheets/sheetHelpers';
import { stageForStatus } from '@/lib/orders/orderLifecycle';
import { parseIntSafe } from '@/lib/apiHelpers';
import {
  ACTIVE_PIPELINE_STAGES,
  PIPELINE_STAGE_LABELS,
  computeInvoiceBalances,
  computePipeline,
  findDuplicateInvoices,
  findDuplicateItems,
  findOrderValueMismatches,
  isDateInRange,
  isPendingMR,
  isValidISODate,
  isVerifiedPayment,
  matchesActivityDate,
  orderHasCompletedDispatch,
  roundMoney,
  sumVerifiedPayments,
} from './otdMetrics.mjs';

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

function serializeOrder(row) {
  const orderStatus = parseText(row['Order Status']) || 'Processing';
  return {
    orderId: parseText(row['Order ID']),
    orderNumber: parseText(row['Order Number']),
    customerId: parseText(row['Customer ID']),
    customerName: parseText(row['Customer Name']),
    orderDate: normalizeExcelDate(row['Order Date']) || parseText(row['Order Date']) || '',
    orderDateRaw: parseText(row['Order Date']),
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
    orderedQty: parseNumberOrZero(row['Ordered Qty']),
    unitPrice: parseNumberOrZero(row['Unit Price']),
    totalAmount: parseNumberOrZero(row['Total Amount']),
    shortQty: parseNumberOrZero(row['Short Qty']),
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
    dispatchDate: normalizeExcelDate(row['Dispatch Date']) || parseText(row['Dispatch Date']) || '',
    dispatchDateRaw: parseText(row['Dispatch Date']),
    dispatchStatus: parseText(row['Dispatch Status']) || 'Pending',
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

/**
 * Non-date filters (customer / division / status / priority) apply to the
 * parent Order for every metric. Date filtering is applied separately because
 * order metrics use Order Date while activity metrics use their own date.
 */
function matchesDimensionFilters(order, filters) {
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

  if (filters.orderStatus && order.orderStatus.toLowerCase() !== filters.orderStatus.toLowerCase()) {
    return false;
  }

  if (filters.priority && order.priority !== filters.priority) {
    return false;
  }

  return true;
}

function matchesOrderDateFilter(order, dateFrom, dateTo) {
  if (!dateFrom && !dateTo) return true;
  // Only orders with a real ISO date can belong to a date range.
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
      orderDate: parent ? parent.orderDate : '',
      orderNumber: parent ? parent.orderNumber : '',
      customerName: parent ? parent.customerName : '',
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

function collectDateIssues({ orders, invoices, mrs, payments, dispatches, deliveries }) {
  const issues = [];

  const addIssue = ({ entity, recordId, orderId, field, rawValue, isoValue }) => {
    const raw = parseText(rawValue);
    if (!raw) {
      issues.push({
        entity,
        recordId,
        orderId,
        field,
        rawValue: '',
        reason: 'missing',
      });
      return;
    }
    if (!isValidISODate(isoValue)) {
      issues.push({
        entity,
        recordId,
        orderId,
        field,
        rawValue: raw,
        reason: 'unparseable or outside the supported 1900-2100 date range',
      });
    }
  };

  for (const order of orders) {
    addIssue({
      entity: 'Orders',
      recordId: order.orderId,
      orderId: order.orderId,
      field: 'Order Date',
      rawValue: order.orderDateRaw,
      isoValue: order.orderDate,
    });
  }
  for (const invoice of invoices) {
    addIssue({
      entity: 'Invoices',
      recordId: invoice.invoiceId,
      orderId: invoice.orderId,
      field: 'Invoice Date',
      rawValue: invoice.invoiceDateRaw,
      isoValue: invoice.invoiceDate,
    });
  }
  for (const mr of mrs) {
    addIssue({
      entity: 'Material_Requests',
      recordId: mr.mrId,
      orderId: mr.orderId,
      field: 'Request Date',
      rawValue: mr.requestDateRaw,
      isoValue: mr.requestDate,
    });
  }
  for (const payment of payments) {
    addIssue({
      entity: 'Payments',
      recordId: payment.paymentId,
      orderId: payment.orderId,
      field: 'Payment Date',
      rawValue: payment.paymentDateRaw,
      isoValue: payment.paymentDate,
    });
  }
  for (const dispatch of dispatches) {
    addIssue({
      entity: 'Dispatch',
      recordId: dispatch.dispatchId,
      orderId: dispatch.orderId,
      field: 'Dispatch Date',
      rawValue: dispatch.dispatchDateRaw,
      isoValue: dispatch.dispatchDate,
    });
  }
  for (const delivery of deliveries) {
    addIssue({
      entity: 'Delivery',
      recordId: delivery.deliveryId,
      orderId: delivery.orderId,
      field: 'Delivery Date',
      rawValue: delivery.deliveryDateRaw,
      isoValue: delivery.deliveryDate,
    });
  }

  return issues;
}

/**
 * Data-quality report. Nothing here changes the source data or removes rows:
 * duplicate-looking records are reported and still counted in the metrics.
 */
function buildDataQuality({
  orders,
  items,
  mrs,
  invoices,
  payments,
  dispatches,
  deliveries,
  orderMap,
  allContextByOrder,
  activityMRs,
  orderCohortIds,
}) {
  const malformedDates = collectDateIssues({
    orders,
    invoices,
    mrs,
    payments,
    dispatches,
    deliveries,
  });

  const allPipeline = computePipeline(orders, allContextByOrder);
  const overpaymentReport = computeInvoiceBalances(invoices, payments);
  const duplicateInvoices = findDuplicateInvoices(invoices);
  const duplicateItems = findDuplicateItems(items);
  const orderValueMismatches = findOrderValueMismatches(orders, items);
  const blankPriorityOrders = orders
    .filter((order) => !order.priority)
    .map((order) => order.orderId);

  const negativeOrZeroInvoices = invoices
    .filter((invoice) => invoice.totalInvoiceAmount <= 0)
    .map((invoice) => ({
      invoiceId: invoice.invoiceId,
      orderId: invoice.orderId,
      invoiceDate: invoice.invoiceDate,
      totalInvoiceAmount: invoice.totalInvoiceAmount,
      invoiceStatus: invoice.invoiceStatus,
      reason: invoice.totalInvoiceAmount < 0 ? 'negative invoice amount' : 'zero invoice amount',
    }));

  const orphanRecords = [];
  for (const [entity, records, idField] of [
    ['Invoices', invoices, 'invoiceId'],
    ['Material_Requests', mrs, 'mrId'],
    ['Payments', payments, 'paymentId'],
    ['Dispatch', dispatches, 'dispatchId'],
    ['Delivery', deliveries, 'deliveryId'],
  ]) {
    for (const record of records) {
      if (!orderMap.has(record.orderId)) {
        orphanRecords.push({
          entity,
          recordId: record[idField],
          orderId: record.orderId,
          reason: 'parent Order not found',
        });
      }
    }
  }

  const mrDateBasisDifferences = activityMRs
    .filter((mr) => !orderCohortIds.has(mr.orderId))
    .map((mr) => ({
      mrId: mr.mrId,
      orderId: mr.orderId,
      orderDate: mr.orderDate,
      requestDate: mr.requestDate,
      reason: 'MR Request Date is in the selected range but parent Order Date is outside it',
    }));

  const paymentsWithoutInvoice = payments
    .filter((payment) => !payment.invoiceId)
    .map((payment) => ({
      paymentId: payment.paymentId,
      orderId: payment.orderId,
      reason: 'Payment has no Invoice ID — not allocated to any invoice balance',
    }));

  const summary = {
    malformedDates: malformedDates.length,
    lifecycleMismatches: allPipeline.unresolved.length,
    lifecycleNotes: allPipeline.notes.length,
    duplicateInvoiceGroups: duplicateInvoices.length,
    duplicateItemGroups: duplicateItems.length,
    orderValueMismatches: orderValueMismatches.length,
    blankPriorities: blankPriorityOrders.length,
    negativeOrZeroInvoices: negativeOrZeroInvoices.length,
    overpayments: overpaymentReport.overpayments.length,
    orphanRecords: orphanRecords.length + paymentsWithoutInvoice.length,
    mrDateBasisDifferences: mrDateBasisDifferences.length,
  };

  return {
    summary,
    malformedDates,
    lifecycleMismatches: allPipeline.unresolved,
    lifecycleNotes: allPipeline.notes,
    duplicateInvoices,
    duplicateItems,
    orderValueMismatches,
    blankPriorityOrders,
    negativeOrZeroInvoices,
    overpayments: overpaymentReport.overpayments,
    orphanRecords,
    paymentsWithoutInvoice,
    mrDateBasisDifferences,
  };
}

/**
 * Returns the detail records for a given dashboard card metric, using exactly
 * the same predicates as the KPI calculation so count and records agree.
 */
function getCardRecords(cardType, {
  orderCohort,
  mrs,
  pendingInvoiceRecords,
  dispatchesByOrder,
  pipelineAssignments,
}) {
  // Order-based cards read the same single-stage assignment the pipeline and
  // KPI totals use, so the card count always matches its detail rows.
  const inStage = (stage) =>
    orderCohort.filter((order) => pipelineAssignments.get(order.orderId) === stage);

  switch (cardType) {
    case 'totalOrders':
      return [...orderCohort];
    case 'pendingOrders':
      return orderCohort.filter((order) =>
        ACTIVE_PIPELINE_STAGES.has(pipelineAssignments.get(order.orderId))
      );
    case 'ordersReadyForBilling':
      return inStage('Ready for Billing');
    case 'materialRequired':
      return inStage('MRs');
    case 'pendingMRs':
      return [...mrs];
    case 'pendingInvoices':
      return [...pendingInvoiceRecords];
    case 'outstandingPayments':
      return [...pendingInvoiceRecords];
    case 'readyForDispatch':
      return inStage('Dispatch');
    case 'dispatchedOrders':
      return orderCohort.filter((order) =>
        orderHasCompletedDispatch(order, dispatchesByOrder.get(order.orderId) || [])
      );
    case 'deliveredOrders':
      return inStage('Delivered');
    case 'pendingDeliveries':
      return inStage('Pending Deliveries');
    case 'closedOrders':
      return inStage('Closed');
    case 'totalOrderValue':
      return [...orderCohort];
    default:
      return [...orderCohort];
  }
}

export async function getOTDDashboard(filters = {}) {
  const {
    customer,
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

  const filterParams = { customer, division, orderStatus, priority };
  const dimensionOrders = orders.filter((order) => matchesDimensionFilters(order, filterParams));
  const dimensionIds = new Set(dimensionOrders.map((order) => order.orderId));

  // Order/status metrics keep the existing Order Date cohort.
  const orderCohort = dimensionOrders.filter((order) =>
    matchesOrderDateFilter(order, dateFrom, dateTo)
  );
  const orderCohortIds = new Set(orderCohort.map((order) => order.orderId));

  const cohortItems = items.filter((item) => orderCohortIds.has(item.orderId));
  const cohortMRs = mrs.filter((mr) => orderCohortIds.has(mr.orderId));
  const cohortInvoices = invoices.filter((invoice) => orderCohortIds.has(invoice.orderId));
  const cohortDispatches = dispatches.filter((dispatch) => orderCohortIds.has(dispatch.orderId));
  const cohortDeliveries = deliveries.filter((delivery) => orderCohortIds.has(delivery.orderId));

  const itemsByOrder = groupBy(cohortItems, 'orderId');
  const mrsByOrder = groupBy(cohortMRs, 'orderId');
  const invoicesByOrder = groupBy(cohortInvoices, 'orderId');
  const dispatchesByOrder = groupBy(cohortDispatches, 'orderId');
  const deliveriesByOrder = groupBy(cohortDeliveries, 'orderId');
  const allContextByOrder = buildContextByOrder(
    orders,
    groupBy(items, 'orderId'),
    groupBy(mrs, 'orderId'),
    groupBy(invoices, 'orderId'),
    groupBy(dispatches, 'orderId'),
    groupBy(deliveries, 'orderId')
  );
  const cohortContextByOrder = buildContextByOrder(
    orderCohort,
    itemsByOrder,
    mrsByOrder,
    invoicesByOrder,
    dispatchesByOrder,
    deliveriesByOrder
  );

  // ---------------- Activity cohorts (own business date, not Order Date) ----------------
  const activityInvoices = invoices.filter(
    (invoice) =>
      dimensionIds.has(invoice.orderId) &&
      matchesActivityDate(invoice.invoiceDate, dateFrom, dateTo)
  );
  const activityPayments = payments.filter(
    (payment) =>
      dimensionIds.has(payment.orderId) &&
      matchesActivityDate(payment.paymentDate, dateFrom, dateTo) &&
      isVerifiedPayment(payment)
  );
  const activityMRs = mrs.filter(
    (mr) =>
      dimensionIds.has(mr.orderId) &&
      matchesActivityDate(mr.requestDate, dateFrom, dateTo) &&
      isPendingMR(mr)
  );

  // Balances use every verified payment linked to the invoice (by Invoice ID),
  // regardless of the payment's own date, so an invoice's current balance is
  // correct even if the payment was recorded in a different period.
  const invoiceBalance = computeInvoiceBalances(activityInvoices, payments);
  const pendingInvoiceRecords = invoiceBalance.pendingInvoices;
  const totalPaidAmount = sumVerifiedPayments(activityPayments);

  // ---------------- Dashboard metrics ----------------
  // One classifier drives the pipeline, the order-based KPI totals and the
  // card detail records, so a delivered/closed order can never also be counted
  // in Processing (or any earlier stage).
  const pipeline = computePipeline(orderCohort, cohortContextByOrder);
  const stageCount = (stage) =>
    orderCohort.filter((order) => pipeline.assignments.get(order.orderId) === stage).length;

  const totalOrders = orderCohort.length;
  const pendingOrders = orderCohort.filter((order) =>
    ACTIVE_PIPELINE_STAGES.has(pipeline.assignments.get(order.orderId))
  ).length;
  const ordersReadyForBilling = stageCount('Ready for Billing');
  const materialRequired = stageCount('MRs');
  const pendingMRs = activityMRs.length;
  const pendingInvoices = pendingInvoiceRecords.length;
  const outstandingPayments = invoiceBalance.outstandingTotal;
  const readyForDispatch = stageCount('Dispatch');
  const dispatchedOrders = orderCohort.filter((order) =>
    orderHasCompletedDispatch(order, dispatchesByOrder.get(order.orderId) || [])
  ).length;
  const pendingDeliveries = stageCount('Pending Deliveries');
  const deliveredOrders = stageCount('Delivered');
  const closedOrders = stageCount('Closed');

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

  const pipelineStages = PIPELINE_STAGE_LABELS.map((label) => ({
    label,
    value: pipeline.stages[label] || 0,
  }));

  const workflowSummary = {
    totalOrderValue: roundMoney(
      orderCohort.reduce((sum, order) => sum + order.totalOrderAmount, 0)
    ),
    totalInvoiceValue: invoiceBalance.totalInvoiceAmount,
    totalPaidValue: totalPaidAmount,
    totalOutstanding: outstandingPayments,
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

  const customers = [...new Set(orderCohort.map((order) => order.customerName).filter(Boolean))];
  const divisions = [...new Set(orderCohort.map((order) => order.division).filter(Boolean))];
  const priorities = [...new Set(orderCohort.map((order) => order.priority).filter(Boolean))];

  const dataQuality = buildDataQuality({
    orders,
    items,
    mrs,
    invoices,
    payments,
    dispatches,
    deliveries,
    orderMap,
    allContextByOrder,
    activityMRs,
    orderCohortIds,
  });

  // ---------------- Card detail records + pagination (filter BEFORE paginate) ----------------
  let records = [];
  let total = 0;
  let pagination = null;

  if (cardType) {
    const allRecords = getCardRecords(cardType, {
      orderCohort,
      mrs: activityMRs,
      pendingInvoiceRecords,
      dispatchesByOrder,
      pipelineAssignments: pipeline.assignments,
    });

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
    filterOptions: { customers, divisions, priorities },
    dateBasis: DATE_BASIS,
    dataQuality,
    records,
    total,
    pagination,
    selectedCard: cardType || null,
    dateFrom,
    dateTo,
  };
}
