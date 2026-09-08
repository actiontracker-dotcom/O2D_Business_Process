import { getRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';

function serializeOrder(row) {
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
    orderStatus: parseText(row['Order Status']) || 'New',
    currentStage: parseText(row['Current Stage']) || 'Order Received',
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

function serializePO(row) {
  return {
    poId: parseText(row['Purchase Order ID']),
    mrId: parseText(row['Material Request ID']),
    poStatus: parseText(row['PO Status']) || 'Draft',
  };
}

function serializeOEM(row) {
  return {
    oemId: parseText(row['OEM Order ID']),
    orderId: parseText(row['Order ID']),
    oemStatus: parseText(row['OEM Status']) || 'Pending',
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

function matchesFilters(order, filters) {
  if (!filters) return true;

  if (filters.customer && order.customerId !== filters.customer && order.customerName !== filters.customer) {
    return false;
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

  if (filters.currentStage && order.currentStage.toLowerCase() !== filters.currentStage.toLowerCase()) {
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

export async function getOTDDashboard(filters = {}) {
  const [
    orderRows,
    itemRows,
    mrRows,
    poRows,
    oemRows,
    invoiceRows,
    paymentRows,
    dispatchRows,
    deliveryRows,
  ] = await Promise.all([
    getRows(SHEET_NAMES.ORDERS),
    getRows(SHEET_NAMES.ORDER_ITEMS),
    getRows(SHEET_NAMES.MATERIAL_REQUESTS),
    getRows(SHEET_NAMES.PURCHASE_ORDERS),
    getRows(SHEET_NAMES.OEM_ORDERS),
    getRows(SHEET_NAMES.INVOICES),
    getRows(SHEET_NAMES.PAYMENTS),
    getRows(SHEET_NAMES.DISPATCH),
    getRows(SHEET_NAMES.DELIVERY),
  ]);

  const orders = orderRows
    .filter((r) => String(r['Order ID'] || '').trim() !== '')
    .map(serializeOrder);

  const filteredOrders = orders.filter((o) => matchesFilters(o, filters));
  const filteredOrderIds = new Set(filteredOrders.map((o) => o.orderId));

  const items = itemRows
    .filter((r) => String(r['Order Item ID'] || '').trim() !== '')
    .map(serializeOrderItem);

  const filteredItems = items.filter((i) => filteredOrderIds.has(i.orderId));

  const mrs = mrRows
    .filter((r) => String(r['Material Request ID'] || '').trim() !== '')
    .map(serializeMR);

  const filteredMRs = mrs.filter((m) => filteredOrderIds.has(m.orderId));

  const pos = poRows
    .filter((r) => String(r['Purchase Order ID'] || '').trim() !== '')
    .map(serializePO);

  const filteredPOs = pos.filter((p) => {
    const mr = mrs.find((m) => m.mrId === p.mrId);
    return mr && filteredOrderIds.has(mr.orderId);
  });

  const oems = oemRows
    .filter((r) => String(r['OEM Order ID'] || '').trim() !== '')
    .map(serializeOEM);

  const filteredOEMs = oems.filter((o) => filteredOrderIds.has(o.orderId));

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

  const totalOrders = filteredOrders.length;

  const pendingOrders = filteredOrders.filter((o) =>
    o.orderStatus !== 'Closed' && o.orderStatus !== 'Cancelled'
  ).length;

  const ordersReadyForBilling = filteredOrders.filter((o) => {
    if (o.orderStatus === 'Closed' || o.orderStatus === 'Cancelled') return false;
    const orderItems = filteredItems.filter((i) => i.orderId === o.orderId);
    return orderItems.length > 0 && orderItems.every((i) => i.itemStatus === 'Ready');
  }).length;

  const materialRequired = filteredOrders.filter((o) => {
    if (o.orderStatus === 'Closed' || o.orderStatus === 'Cancelled') return false;
    const orderItems = filteredItems.filter((i) => i.orderId === o.orderId);
    return orderItems.some((i) => i.itemStatus !== 'Ready');
  }).length;

  const pendingMRs = filteredMRs.filter((m) =>
    m.status !== 'Completed' && m.status !== 'Cancelled'
  ).length;

  const pendingPOs = filteredPOs.filter((p) =>
    p.poStatus !== 'Completed' && p.poStatus !== 'Cancelled'
  ).length;

  const pendingOEMs = filteredOEMs.filter((o) =>
    o.oemStatus !== 'Completed' && o.oemStatus !== 'Cancelled'
  ).length;

  const pendingInvoices = filteredInvoices.filter((i) =>
    i.invoiceStatus !== 'Paid' && i.invoiceStatus !== 'Cancelled'
  ).length;

  const totalInvoiceAmount = filteredInvoices.reduce((sum, i) => sum + i.totalInvoiceAmount, 0);
  const totalPaidAmount = filteredPayments
    .filter((p) => p.paymentStatus === 'Verified' || p.paymentStatus === 'Cleared')
    .reduce((sum, p) => sum + p.paymentAmount, 0);
  const outstandingPayments = Math.max(totalInvoiceAmount - totalPaidAmount, 0);

  const readyForDispatch = filteredOrders.filter((o) => {
    if (o.orderStatus === 'Closed' || o.orderStatus === 'Cancelled') return false;
    const hasDispatch = filteredDispatches.some((d) => d.orderId === o.orderId);
    return !hasDispatch;
  }).length;

  const dispatchedOrders = new Set(
    filteredDispatches
      .filter((d) => d.dispatchStatus === 'Completed' || d.dispatchStatus === 'In Transit')
      .map((d) => d.orderId)
  ).size;

  const pendingDeliveries = filteredDeliveries.filter((d) =>
    d.deliveryStatus !== 'Completed' && d.deliveryStatus !== 'Verified' && d.deliveryStatus !== 'Cancelled'
  ).length;

  const deliveredOrders = new Set(
    filteredDeliveries
      .filter((d) => d.deliveryStatus === 'Completed' || d.deliveryStatus === 'Verified')
      .map((d) => d.orderId)
  ).size;

  const closedOrders = filteredOrders.filter((o) => o.orderStatus === 'Closed').length;

  const kpis = {
    totalOrders,
    pendingOrders,
    ordersReadyForBilling,
    materialRequired,
    pendingMRs,
    pendingPOs,
    pendingOEMs,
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

  return {
    kpis,
    workflowSummary,
    filterOptions: { customers, divisions, salesPersons, priorities },
  };
}
