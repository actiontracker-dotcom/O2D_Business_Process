import { readSheet, getRows, appendRows, updateRow } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { setOrderLifecycle, getOrderItems } from '@/lib/orders/ordersService';
import { createDispatch, getDispatches } from '@/lib/dispatch/dispatchService';
import { LIFECYCLE, normalizeLifecycle, isTerminal, assertTransition, filterByMasterOrLegacyStatus } from '@/lib/orders/orderLifecycle';
import { resolveDateRange, isDateInRange } from '@/lib/utils/datePresets';
import { triggerEmailNotification, EMAIL_EVENTS } from '@/lib/email/emailService';
import { getFinancialSummaryEngine } from '@/lib/payments/financialSummaryService';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function serializePayment(row, lifecycleMap, customerMap) {
  const orderId = parseText(row['Order ID']);
  return {
    paymentId: parseText(row['Payment ID']),
    invoiceId: parseText(row['Invoice ID']),
    orderId,
    customerId: parseText(row['Customer ID']),
    customerName: orderId ? (customerMap?.get(orderId) || '') : '',
    invoiceAmount: parseNumber(row['Invoice Amount']),
    paymentAmount: parseNumber(row['Payment Amount']),
    paymentDate: normalizeExcelDate(row['Payment Date']) || parseText(row['Payment Date']) || '',
    paymentMode: parseText(row['Payment Mode']),
    transactionReference: parseText(row['Transaction Reference']),
    bank: parseText(row['Bank']),
    paymentStatus: parseText(row['Payment Status']) || 'Pending',
    verifiedBy: parseText(row['Verified By']),
    verificationDate: normalizeExcelDate(row['Verification Date']) || parseText(row['Verification Date']) || '',
    remark: parseText(row['Remark']),
    createdDate: normalizeExcelDate(row['Created Date']) || parseText(row['Created Date']) || '',
    orderLifecycle: orderId ? (lifecycleMap?.get(orderId) || undefined) : undefined,
    __rowIndex: row.__rowIndex,
  };
}

async function buildLifecycleMap(orderIds) {
  const lifecycleMap = new Map();
  const customerMap = new Map();
  const ids = [...new Set((orderIds || []).filter(Boolean))];
  if (ids.length === 0) return { lifecycleMap, customerMap };
  try {
    const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDERS);
    const wanted = new Set(ids);
    for (const rowArray of dataRows) {
      const rowObj = {};
      headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
        if (original) rowObj[original] = rowArray[colIndex];
        if (baseNormalized) rowObj[baseNormalized] = rowArray[colIndex];
      });
      const oid = parseText(rowObj['Order ID'] || rowObj['order id']);
      if (oid && wanted.has(oid)) {
        lifecycleMap.set(oid, normalizeLifecycle(parseText(rowObj['Order Status'] || rowObj['order status'])));
        const cname = parseText(rowObj['Customer Name'] || rowObj['customer name']);
        if (cname) customerMap.set(oid, cname);
      }
    }
  } catch { /* omit */ }
  return { lifecycleMap, customerMap };
}

function serializeInvoice(row) {
  return {
    invoiceId: parseText(row['Invoice ID']),
    invoiceNumber: parseText(row['Invoice Number']),
    orderId: parseText(row['Order ID']),
    customerId: parseText(row['Customer ID']),
    totalInvoiceAmount: parseNumber(row['Total Invoice Amount']),
    invoiceStatus: parseText(row['Invoice Status']) || 'Draft',
  };
}

export function isVerifiedPaymentStatus(status) {
  if (!status) return false;
  const s = String(status).trim().toLowerCase();
  return s === 'verified' || s === 'cleared' || s === 'paid' || s === 'success' || s === 'completed';
}

/**
 * Calculates payment status for an invoice based on its payments.
 * Returns { totalPaid, balance, paymentStatus }
 */
export function calculatePaymentStatus(invoiceAmount, payments) {
  const invAmt = parseNumberOrZero(invoiceAmount);
  const totalPaid = (payments || []).reduce((sum, p) => {
    const st = parseText(p['Payment Status'] || p.paymentStatus);
    if (isVerifiedPaymentStatus(st)) {
      return sum + parseNumberOrZero(p['Payment Amount'] || p.paymentAmount);
    }
    return sum;
  }, 0);

  const roundedPaid = Math.round(totalPaid * 100) / 100;
  const balance = Math.max(0, Math.round((invAmt - roundedPaid) * 100) / 100);

  let paymentStatus = 'Unpaid';
  if (invAmt > 0 && balance < 0.01) {
    paymentStatus = 'Paid';
  } else if (roundedPaid > 0) {
    paymentStatus = 'Partially Paid';
  }

  return { totalPaid: roundedPaid, balance, paymentStatus };
}

export async function getPayments({ invoiceId, orderId, status } = {}) {
  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.PAYMENTS);
  const rows = dataRows.map((r) => {
    const obj = {};
    headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
      if (original) obj[original] = r[colIndex];
      if (baseNormalized) obj[baseNormalized] = r[colIndex];
    });
    return obj;
  });
  let list = rows.filter((r) => String(r['Payment ID'] || r['payment id'] || r['Invoice ID'] || r['invoice id'] || r['Order ID'] || r['order id'] || '').trim() !== '');

  if (invoiceId) {
    list = list.filter((r) => parseText(r['Invoice ID']) === invoiceId);
  }

  if (orderId) {
    list = list.filter((r) => parseText(r['Order ID']) === orderId);
  }

  list.sort((a, b) => {
    const dateA = parseText(a['Payment Date'] || a['Created Date'] || '');
    const dateB = parseText(b['Payment Date'] || b['Created Date'] || '');
    return dateB.localeCompare(dateA);
  });

  const { lifecycleMap, customerMap } = await buildLifecycleMap(list.map((r) => parseText(r['Order ID'])));

  if (status) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'active payments' || wanted === 'payment') {
      list = list.filter((row) => {
        const lc = String(lifecycleMap.get(parseText(row['Order ID'])) || '').trim().toLowerCase();
        const st = String(parseText(row['Payment Status']) || '').trim().toLowerCase();
        return lc === 'payment' || st === 'pending';
      });
    } else if (wanted === 'all' || wanted === 'all payments' || wanted === 'history') {
      // Return all payments without filtering by stage
    } else {
      list = filterByMasterOrLegacyStatus(
        list,
        wanted,
        (row) => lifecycleMap.get(parseText(row['Order ID'])) || '',
        (row) => parseText(row['Payment Status'])
      );
    }
  }

  return list.map((row) => serializePayment(row, lifecycleMap, customerMap));
}

export async function getPaymentsPage({ status, search, customer, paymentStatus, paymentMode, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const allPayments = await getPayments({ status });
  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);

  const filtered = allPayments.filter((p) => {
    if (search) {
      const term = String(search).trim().toLowerCase();
      if (term) {
        const searchable = [
          p.paymentId,
          p.invoiceId,
          p.orderId,
          p.customerId,
          p.customerName,
          p.transactionReference,
          p.bank,
          p.remark,
        ]
          .join(' ')
          .toLowerCase();
        if (!searchable.includes(term)) return false;
      }
    }

    if (customer) {
      const term = String(customer).trim().toLowerCase();
      if (term && !(p.customerName || '').toLowerCase().includes(term) && !(p.customerId || '').toLowerCase().includes(term)) {
        return false;
      }
    }

    if (paymentStatus && (p.paymentStatus || '').toLowerCase() !== paymentStatus.toLowerCase()) {
      return false;
    }

    if (paymentMode && (p.paymentMode || '').toLowerCase() !== paymentMode.toLowerCase()) {
      return false;
    }

    if (!isDateInRange(p.paymentDate || p.verificationDate || p.createdDate, dateFrom, dateTo)) {
      return false;
    }

    return true;
  });

  const total = filtered.length;
  const safeLimit = Math.min(Math.max(Number.parseInt(limit ?? 20, 10) || 20, 1), 100);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(Math.max(Number.parseInt(page ?? 1, 10) || 1, 1), totalPages);
  const start = (safePage - 1) * safeLimit;
  const engine = await getFinancialSummaryEngine();
  const rawSliced = filtered.slice(start, start + safeLimit);
  const data = rawSliced.map((p) => {
    const finSummary = p.invoiceId
      ? engine.getInvoiceFinancialSummary(p.invoiceId)
      : engine.getOrderFinancialSummary(p.orderId);
    return {
      ...p,
      financialSummary: finSummary,
    };
  });

  const customers = [...new Set(allPayments.map((p) => p.customerName).filter(Boolean))];
  const statuses = [...new Set(allPayments.map((p) => p.paymentStatus).filter(Boolean))];
  const modes = [...new Set(allPayments.map((p) => p.paymentMode).filter(Boolean))];

  return {
    data,
    total,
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
      statuses,
      modes,
    },
  };
}

export async function getPendingPaymentsPage({ search, customer, paymentStatus, orderStatus, deliveryStatus, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const [invoiceRows, paymentRows, orderRows, deliveryRows] = await Promise.all([
    getRows(SHEET_NAMES.INVOICES).catch(() => []),
    getRows(SHEET_NAMES.PAYMENTS).catch(() => []),
    getRows(SHEET_NAMES.ORDERS).catch(() => []),
    getRows(SHEET_NAMES.DELIVERY).catch(() => []),
  ]);

  // Order ID -> Order info map
  const orderMap = new Map();
  for (const r of orderRows) {
    const oid = parseText(r['Order ID']);
    if (oid) {
      orderMap.set(oid, {
        orderId: oid,
        customerName: parseText(r['Customer Name']),
        orderStatus: normalizeLifecycle(parseText(r['Order Status'])),
      });
    }
  }

  // Order ID -> Delivery info map
  const deliveryMap = new Map();
  for (const r of deliveryRows) {
    const oid = parseText(r['Order ID']);
    const status = parseText(r['Delivery Status']) || 'Pending';
    if (oid) {
      deliveryMap.set(oid, status);
    }
  }

  // Invoice ID -> Payment rows map
  const invoicePaymentsMap = new Map();
  for (const r of paymentRows) {
    const invId = parseText(r['Invoice ID']);
    if (invId) {
      if (!invoicePaymentsMap.has(invId)) {
        invoicePaymentsMap.set(invId, []);
      }
      invoicePaymentsMap.get(invId).push(r);
    }
  }

  const activeInvoices = invoiceRows.filter((r) => {
    const invId = parseText(r['Invoice ID']);
    const status = parseText(r['Invoice Status']).toLowerCase();
    return invId && status !== 'cancelled';
  });

  const pendingRecords = [];

  for (const invRow of activeInvoices) {
    const invoiceId = parseText(invRow['Invoice ID']);
    const invoiceNumber = parseText(invRow['Invoice Number']) || invoiceId;
    const orderId = parseText(invRow['Order ID']);
    const customerId = parseText(invRow['Customer ID']);
    const invoiceDate = normalizeExcelDate(invRow['Invoice Date']) || parseText(invRow['Invoice Date']) || '';
    const invoiceAmount = parseNumberOrZero(invRow['Total Invoice Amount']);

    const payments = invoicePaymentsMap.get(invoiceId) || [];

    // Calculate verified/cleared amount received
    let amountReceived = 0;
    let lastPaymentDate = '';
    for (const p of payments) {
      const pStatus = parseText(p['Payment Status']).toLowerCase();
      if (isVerifiedPaymentStatus(pStatus)) {
        amountReceived += parseNumberOrZero(p['Payment Amount']);
      }
      const pDate = normalizeExcelDate(p['Payment Date']) || parseText(p['Payment Date']) || normalizeExcelDate(p['Verification Date']) || parseText(p['Verification Date']) || '';
      if (pDate && (!lastPaymentDate || pDate > lastPaymentDate)) {
        lastPaymentDate = pDate;
      }
    }

    amountReceived = Math.round(amountReceived * 100) / 100;
    const pendingAmount = Math.max(0, Math.round((invoiceAmount - amountReceived) * 100) / 100);

    // Only include invoices with outstanding pending amount (> 0.01)
    if (pendingAmount < 0.01) continue;

    const pStatus = amountReceived > 0 ? 'Partially Paid' : 'Unpaid';

    const orderInfo = orderMap.get(orderId) || {};
    const cName = orderInfo.customerName || parseText(invRow['Customer Name']) || customerId || '';
    const oStatus = orderInfo.orderStatus || 'Invoice';

    let dStatus = 'Pending';
    if (oStatus === 'Delivered' || oStatus === 'Closed') {
      dStatus = 'Delivered';
    } else if (deliveryMap.has(orderId)) {
      const rawDelStatus = deliveryMap.get(orderId);
      dStatus = rawDelStatus.toLowerCase() === 'completed' || rawDelStatus.toLowerCase() === 'verified' ? 'Delivered' : 'In Progress';
    } else if (oStatus === 'Delivery' || oStatus === 'Dispatch') {
      dStatus = 'In Progress';
    }

    pendingRecords.push({
      invoiceId,
      invoiceNumber,
      orderId,
      customerId,
      customerName: cName,
      invoiceDate,
      invoiceAmount,
      amountReceived,
      pendingAmount,
      paymentStatus: pStatus,
      orderStatus: oStatus,
      deliveryStatus: dStatus,
      lastPaymentDate,
      paymentsCount: payments.length,
    });
  }

  // Date range resolver
  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);

  // Filter records
  const filtered = pendingRecords.filter((r) => {
    if (search) {
      const term = String(search).trim().toLowerCase();
      if (term) {
        const searchable = [
          r.customerName,
          r.orderId,
          r.invoiceId,
          r.invoiceNumber,
        ].join(' ').toLowerCase();
        if (!searchable.includes(term)) return false;
      }
    }

    if (customer) {
      const term = String(customer).trim().toLowerCase();
      if (term && !(r.customerName || '').toLowerCase().includes(term) && !(r.customerId || '').toLowerCase().includes(term)) {
        return false;
      }
    }

    if (paymentStatus && (r.paymentStatus || '').toLowerCase() !== paymentStatus.toLowerCase()) {
      return false;
    }

    if (orderStatus && (r.orderStatus || '').toLowerCase() !== orderStatus.toLowerCase()) {
      return false;
    }

    if (deliveryStatus && (r.deliveryStatus || '').toLowerCase() !== deliveryStatus.toLowerCase()) {
      return false;
    }

    if (!isDateInRange(r.invoiceDate || r.lastPaymentDate, dateFrom, dateTo)) {
      return false;
    }

    return true;
  });

  // KPI aggregates from ALL filtered pending invoices (unique invoice level)
  const totalPendingInvoices = filtered.length;
  const totalOutstandingAmount = Math.round(filtered.reduce((sum, r) => sum + r.pendingAmount, 0) * 100) / 100;
  const partiallyPaidCount = filtered.filter((r) => r.paymentStatus === 'Partially Paid').length;
  const unpaidCount = filtered.filter((r) => r.paymentStatus === 'Unpaid').length;

  // Pagination
  const total = filtered.length;
  const safeLimit = Math.min(Math.max(Number.parseInt(limit ?? 20, 10) || 20, 1), 100);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(Math.max(Number.parseInt(page ?? 1, 10) || 1, 1), totalPages);
  const start = (safePage - 1) * safeLimit;
  const data = filtered.slice(start, start + safeLimit);

  const customers = [...new Set(pendingRecords.map((r) => r.customerName).filter(Boolean))];
  const orderStatuses = [...new Set(pendingRecords.map((r) => r.orderStatus).filter(Boolean))];

  return {
    data,
    total,
    summary: {
      totalPendingInvoices,
      totalOutstandingAmount,
      partiallyPaidCount,
      unpaidCount,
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
      paymentStatuses: ['Partially Paid', 'Unpaid'],
      orderStatuses,
      deliveryStatuses: ['Delivered', 'In Progress', 'Pending'],
    },
  };
}

export async function getPaidInvoicesPage({ search, customer, orderStatus, deliveryStatus, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const [invoiceRows, paymentRows, orderRows, deliveryRows] = await Promise.all([
    getRows(SHEET_NAMES.INVOICES).catch(() => []),
    getRows(SHEET_NAMES.PAYMENTS).catch(() => []),
    getRows(SHEET_NAMES.ORDERS).catch(() => []),
    getRows(SHEET_NAMES.DELIVERY).catch(() => []),
  ]);

  const orderMap = new Map();
  for (const r of orderRows) {
    const oid = parseText(r['Order ID']);
    if (oid) {
      orderMap.set(oid, {
        orderId: oid,
        customerName: parseText(r['Customer Name']),
        orderStatus: normalizeLifecycle(parseText(r['Order Status'])),
      });
    }
  }

  const deliveryMap = new Map();
  for (const r of deliveryRows) {
    const oid = parseText(r['Order ID']);
    const status = parseText(r['Delivery Status']) || 'Pending';
    if (oid) {
      deliveryMap.set(oid, status);
    }
  }

  const invoicePaymentsMap = new Map();
  for (const r of paymentRows) {
    const invId = parseText(r['Invoice ID']);
    if (invId) {
      if (!invoicePaymentsMap.has(invId)) {
        invoicePaymentsMap.set(invId, []);
      }
      invoicePaymentsMap.get(invId).push(r);
    }
  }

  const activeInvoices = invoiceRows.filter((r) => {
    const invId = parseText(r['Invoice ID']);
    const status = parseText(r['Invoice Status']).toLowerCase();
    return invId && status !== 'cancelled';
  });

  const paidRecords = [];

  for (const invRow of activeInvoices) {
    const invoiceId = parseText(invRow['Invoice ID']);
    const invoiceNumber = parseText(invRow['Invoice Number']) || invoiceId;
    const orderId = parseText(invRow['Order ID']);
    const customerId = parseText(invRow['Customer ID']);
    const invoiceDate = normalizeExcelDate(invRow['Invoice Date']) || parseText(invRow['Invoice Date']) || '';
    const invoiceAmount = parseNumberOrZero(invRow['Total Invoice Amount']);

    const payments = invoicePaymentsMap.get(invoiceId) || [];

    let amountReceived = 0;
    let lastPaymentDate = '';
    for (const p of payments) {
      const pStatus = parseText(p['Payment Status']).toLowerCase();
      if (isVerifiedPaymentStatus(pStatus)) {
        amountReceived += parseNumberOrZero(p['Payment Amount']);
      }
      const pDate = normalizeExcelDate(p['Payment Date']) || parseText(p['Payment Date']) || normalizeExcelDate(p['Verification Date']) || parseText(p['Verification Date']) || '';
      if (pDate && (!lastPaymentDate || pDate > lastPaymentDate)) {
        lastPaymentDate = pDate;
      }
    }

    amountReceived = Math.round(amountReceived * 100) / 100;
    const pendingAmount = Math.max(0, Math.round((invoiceAmount - amountReceived) * 100) / 100);

    // Only include fully paid invoices (pendingAmount < 0.01 and invoiceAmount > 0)
    if (invoiceAmount > 0 && pendingAmount >= 0.01) continue;

    const orderInfo = orderMap.get(orderId) || {};
    const cName = orderInfo.customerName || parseText(invRow['Customer Name']) || customerId || '';
    const oStatus = orderInfo.orderStatus || 'Invoice';

    let dStatus = 'Pending';
    if (oStatus === 'Delivered' || oStatus === 'Closed') {
      dStatus = 'Delivered';
    } else if (deliveryMap.has(orderId)) {
      const rawDelStatus = deliveryMap.get(orderId);
      dStatus = rawDelStatus.toLowerCase() === 'completed' || rawDelStatus.toLowerCase() === 'verified' ? 'Delivered' : 'In Progress';
    } else if (oStatus === 'Delivery' || oStatus === 'Dispatch') {
      dStatus = 'In Progress';
    }

    paidRecords.push({
      invoiceId,
      invoiceNumber,
      orderId,
      customerId,
      customerName: cName,
      invoiceDate,
      invoiceAmount,
      amountReceived,
      pendingAmount: 0,
      paymentStatus: 'Paid',
      orderStatus: oStatus,
      deliveryStatus: dStatus,
      lastPaymentDate,
      paymentsCount: payments.length,
    });
  }

  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);

  const filtered = paidRecords.filter((r) => {
    if (search) {
      const term = String(search).trim().toLowerCase();
      if (term) {
        const searchable = [
          r.customerName,
          r.orderId,
          r.invoiceId,
          r.invoiceNumber,
        ].join(' ').toLowerCase();
        if (!searchable.includes(term)) return false;
      }
    }

    if (customer) {
      const term = String(customer).trim().toLowerCase();
      if (term && !(r.customerName || '').toLowerCase().includes(term) && !(r.customerId || '').toLowerCase().includes(term)) {
        return false;
      }
    }

    if (orderStatus && (r.orderStatus || '').toLowerCase() !== orderStatus.toLowerCase()) {
      return false;
    }

    if (deliveryStatus && (r.deliveryStatus || '').toLowerCase() !== deliveryStatus.toLowerCase()) {
      return false;
    }

    if (!isDateInRange(r.invoiceDate || r.lastPaymentDate, dateFrom, dateTo)) {
      return false;
    }

    return true;
  });

  const total = filtered.length;
  const safeLimit = Math.min(Math.max(Number.parseInt(limit ?? 20, 10) || 20, 1), 100);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(Math.max(Number.parseInt(page ?? 1, 10) || 1, 1), totalPages);
  const start = (safePage - 1) * safeLimit;
  const data = filtered.slice(start, start + safeLimit);

  const customers = [...new Set(paidRecords.map((r) => r.customerName).filter(Boolean))];
  const orderStatuses = [...new Set(paidRecords.map((r) => r.orderStatus).filter(Boolean))];

  return {
    data,
    total,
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
      paymentStatuses: ['Paid'],
      orderStatuses,
      deliveryStatuses: ['Delivered', 'In Progress', 'Pending'],
    },
  };
}

export async function getPayment(paymentId) {
  if (!paymentId) return null;
  const target = String(paymentId).trim().toLowerCase();
  let rows = await getRows(SHEET_NAMES.PAYMENTS);
  let row = rows.find((r) => {
    const id = parseText(r['Payment ID']).toLowerCase();
    const ref = parseText(r['Transaction Reference']).toLowerCase();
    return id === target || ref === target;
  });

  // Fallback: If not found in memory cache, force-refresh sheet cache to ensure newly recorded payments are found!
  if (!row) {
    try {
      rows = await getRows(SHEET_NAMES.PAYMENTS, { forceRefresh: true });
      row = rows.find((r) => {
        const id = parseText(r['Payment ID']).toLowerCase();
        const ref = parseText(r['Transaction Reference']).toLowerCase();
        return id === target || ref === target;
      });
    } catch { /* ignore */ }
  }

  if (!row) return null;
  const orderId = parseText(row['Order ID']);
  const invoiceId = parseText(row['Invoice ID']);
  const { lifecycleMap, customerMap } = await buildLifecycleMap([orderId]);
  const payment = serializePayment(row, lifecycleMap, customerMap);

  const engine = await getFinancialSummaryEngine();
  const financialSummary = invoiceId
    ? engine.getInvoiceFinancialSummary(invoiceId)
    : engine.getOrderFinancialSummary(orderId);

  let items = [];
  if (orderId) {
    try {
      items = await getOrderItems(orderId);
    } catch { /* omit */ }
  }
  return { ...payment, items, financialSummary };
}

/**
 * Returns payment summary for an invoice: totalPaid, balance, paymentStatus, and payment list.
 */
export async function getInvoicePaymentSummary(invoiceId) {
  const invoiceRows = await getRows(SHEET_NAMES.INVOICES);
  const invoiceRow = invoiceRows.find((r) => parseText(r['Invoice ID']) === invoiceId);
  if (!invoiceRow) return null;

  const invoice = serializeInvoice(invoiceRow);
  const paymentRows = await getRows(SHEET_NAMES.PAYMENTS);
  const invoicePayments = paymentRows.filter((r) => parseText(r['Invoice ID']) === invoiceId);

  const { totalPaid, balance, paymentStatus } = calculatePaymentStatus(
    invoice.totalInvoiceAmount || 0,
    invoicePayments
  );

  const { lifecycleMap, customerMap } = await buildLifecycleMap([invoice.orderId]);
  return {
    invoiceId: invoice.invoiceId,
    invoiceNumber: invoice.invoiceNumber,
    orderId: invoice.orderId,
    invoiceAmount: invoice.totalInvoiceAmount,
    totalPaid,
    balance,
    paymentStatus,
    orderLifecycle: lifecycleMap.get(invoice.orderId) || undefined,
    payments: invoicePayments.map((row) => serializePayment(row, lifecycleMap, customerMap)),
  };
}

export async function createPayment(invoiceId, paymentData, user = 'System') {
  const today = todaySheetDate();

  const invoiceRows = await getRows(SHEET_NAMES.INVOICES);
  const invoiceRow = invoiceRows.find((r) => parseText(r['Invoice ID']) === invoiceId);

  if (!invoiceRow) {
    return { success: false, error: 'Invoice not found' };
  }

  const invoice = serializeInvoice(invoiceRow);

  if (invoice.invoiceStatus.toLowerCase() === 'cancelled') {
    return { success: false, error: 'Cannot record payment for cancelled Invoice' };
  }

  const paymentAmount = parseNumberOrZero(paymentData.paymentAmount);
  if (paymentAmount <= 0) {
    return { success: false, error: 'Payment amount must be greater than zero' };
  }

  const paymentRows = await getRows(SHEET_NAMES.PAYMENTS);
  const invoicePayments = paymentRows.filter((r) => parseText(r['Invoice ID']) === invoiceId);
  const { totalPaid, balance } = calculatePaymentStatus(invoice.totalInvoiceAmount || 0, invoicePayments);

  if (paymentAmount > balance + 0.01) {
    return { success: false, error: `Payment amount (${paymentAmount}) exceeds outstanding balance (${balance})` };
  }

  const paymentId = await generateId(SHEET_NAMES.PAYMENTS);

  const paymentRow = {
    'Payment ID': paymentId,
    'Invoice ID': invoiceId,
    'Order ID': invoice.orderId,
    'Customer ID': invoice.customerId,
    'Invoice Amount': invoice.totalInvoiceAmount || 0,
    'Payment Amount': paymentAmount,
    'Payment Date': paymentData.paymentDate || today,
    'Payment Mode': paymentData.paymentMode || '',
    'Transaction Reference': paymentData.transactionReference || '',
    'Bank': paymentData.bank || '',
    'Payment Status': 'Pending',
    'Verified By': '',
    'Verification Date': '',
    'Remark': paymentData.remark || '',
  };

  await appendRows(SHEET_NAMES.PAYMENTS, [paymentRow]);

  logActivity({
    type: 'Payment Recorded',
    user,
    message: `Payment ${paymentId} recorded for Invoice ${invoice.invoiceNumber}, Amount ${paymentAmount}`,
    meta: { entityType: 'Payments', department: 'Billing', entityId: paymentId, invoiceId },
  });

  triggerEmailNotification({
    event: EMAIL_EVENTS.PAYMENT_CREATED,
    orderId: invoice.orderId,
    previousStage: 'Invoice',
    newStage: 'Payment',
    recordData: {
      id: paymentId,
      invoiceNumber: invoice.invoiceNumber,
      paymentAmount,
      orderStatus: 'Payment',
    },
    extraDetails: { user, recordId: paymentId },
  });

  return {
    success: true,
    paymentId,
    invoiceId,
    paymentAmount,
    invoiceNumber: invoice.invoiceNumber,
  };
}

export async function updatePayment(paymentId, updates, user = 'System') {
  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.PAYMENTS, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Payment ID']) === paymentId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Payment Status']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Payment not found' };
  }

  const allowedFields = [
    'Payment Amount', 'Payment Date', 'Payment Mode', 'Transaction Reference',
    'Bank', 'Payment Status', 'Verified By', 'Verification Date', 'Remark',
  ];
  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  const newStatus = safeUpdates['Payment Status'] || '';

  // Auto-fill Verified By and Verification Date if status is Verified or Cleared
  if (newStatus && ['verified', 'cleared'].includes(newStatus.toLowerCase())) {
    if (!safeUpdates['Verified By'] || !safeUpdates['Verified By'].trim()) {
      safeUpdates['Verified By'] = user || 'Admin';
    }
    if (!safeUpdates['Verification Date'] || !safeUpdates['Verification Date'].trim()) {
      safeUpdates['Verification Date'] = todaySheetDate();
    }
  }

  await updateRow(SHEET_NAMES.PAYMENTS, rowIndex, safeUpdates);

  // Payment verification advances the common Order lifecycle → Dispatch & creates real Dispatch record
  if (newStatus && ['verified', 'cleared'].includes(newStatus.toLowerCase())) {
    try {
      const paymentRow = dataRows[rowIndex];
      const rowObj = {};
      headerIndex.forEach(({ colIndex, original }) => {
        rowObj[original] = paymentRow[colIndex];
      });
      const orderId = parseText(rowObj['Order ID']);
      const invoiceId = parseText(rowObj['Invoice ID']);
      if (orderId) {
        const orderRows = await getRows(SHEET_NAMES.ORDERS);
        const orderRow = orderRows.find((r) => parseText(r['Order ID']) === orderId);
        const orderStatus = orderRow ? normalizeLifecycle(parseText(orderRow['Order Status'])) : '';
        if (orderStatus && !isTerminal(orderStatus)) {
          const transition = assertTransition(orderStatus, LIFECYCLE.DISPATCH);
          if (transition.ok) {
            await setOrderLifecycle(orderId, LIFECYCLE.DISPATCH, user);
          }
        }
        // Idempotently create real Dispatch row
        await ensureDispatchAfterPaymentVerify({ orderId, invoiceId, paymentId, user });
      }
    } catch (err) {
      console.warn('[payments] Lifecycle transition to Dispatch failed:', err.message);
    }
  }

  logActivity({
    type: 'Payment Updated',
    user,
    message: `Payment ${paymentId} updated`,
    meta: {
      entityType: 'Payments',
      department: 'Billing',
      entityId: paymentId,
      oldStatus: newStatus ? oldStatus : '',
      newStatus,
    },
  });

  return { success: true, paymentId };
}

/**
 * After payment verification, ensure exactly one Dispatch work item exists
 * for the linked Order. Idempotent: never creates a second Dispatch for the
 * same Order ID. Uses existing createDispatch (Dispatch sheet + generateId).
 */
async function ensureDispatchAfterPaymentVerify({ orderId, invoiceId, paymentId, user }) {
  if (!orderId) {
    return {
      created: false,
      skipped: true,
      reason: 'Payment is not linked to an Order ID — Dispatch was not created.',
    };
  }

  try {
    const existingList = await getDispatches({ orderId });
    if (existingList.length > 0) {
      const existing = existingList[0];
      return {
        created: false,
        existing: true,
        dispatchId: existing.dispatchId,
        dispatchNumber: existing.dispatchNumber || '',
        dispatchStatus: existing.dispatchStatus,
        reason: `Dispatch already exists for Order ${orderId}.`,
      };
    }

    let dispatchQty = 0;
    try {
      const items = await getOrderItems(orderId);
      dispatchQty = items.reduce((sum, item) => sum + (item.requiredQty || item.orderedQty || 0), 0);
    } catch {
      dispatchQty = 0;
    }

    if (dispatchQty <= 0) {
      return {
        created: false,
        failed: true,
        reason: `Cannot create Dispatch for Order ${orderId}: total order quantity is 0.`,
      };
    }

    const result = await createDispatch({
      orderId,
      invoiceId: invoiceId || '',
      dispatchQty,
      remark: paymentId ? `Auto-created on payment verification (${paymentId})` : 'Auto-created on payment verification',
    }, user);

    if (!result.success) {
      return {
        created: false,
        failed: true,
        reason: (result.errors || []).join('; ') || 'Dispatch creation failed.',
      };
    }

    return {
      created: true,
      dispatchId: result.dispatchId,
      dispatchNumber: result.dispatchNumber || '',
      dispatchStatus: 'Pending',
    };
  } catch (err) {
    return {
      created: false,
      failed: true,
      reason: err.message || 'Dispatch creation failed.',
    };
  }
}

/**
 * Dedicated payment verification action.
 * Sets Payment Status = Verified (with Verified By / Verification Date),
 * advances the Order lifecycle Payment → Dispatch, then ensures a Dispatch
 * record exists (idempotent — never duplicates Dispatch rows).
 */
export async function verifyPayment(paymentId, user = 'System', { remark } = {}) {
  const today = todaySheetDate();
  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.PAYMENTS, { forceRefresh: true });

  let rowIndex = -1;
  let rowObj = null;
  for (let i = 0; i < dataRows.length; i++) {
    const obj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      obj[original] = dataRows[i][colIndex];
    });
    if (parseText(obj['Payment ID']) === paymentId) {
      rowIndex = i;
      rowObj = obj;
      break;
    }
  }

  if (rowIndex === -1 || !rowObj) {
    return { success: false, error: 'Payment not found' };
  }

  const orderId = parseText(rowObj['Order ID']);
  const invoiceId = parseText(rowObj['Invoice ID']);
  const currentStatus = parseText(rowObj['Payment Status']) || 'Pending';

  // Idempotent re-verify: payment already verified/cleared — ensure Dispatch exists.
  if (['verified', 'cleared'].includes(currentStatus.toLowerCase())) {
    let dispatchInfo = null;
    if (orderId) {
      dispatchInfo = await ensureDispatchAfterPaymentVerify({ orderId, invoiceId, paymentId, user });
    } else {
      dispatchInfo = {
        created: false,
        skipped: true,
        reason: 'Payment is not linked to an Order ID — Dispatch was not created.',
      };
    }
    return {
      success: true,
      paymentId,
      orderId,
      invoiceId,
      alreadyVerified: true,
      orderLifecycle: orderId ? LIFECYCLE.DISPATCH : undefined,
      dispatch: dispatchInfo,
    };
  }

  if (currentStatus.toLowerCase() === 'rejected') {
    return { success: false, error: 'Cannot verify a rejected payment' };
  }

  if (orderId) {
    const orderRows = await getRows(SHEET_NAMES.ORDERS);
    const orderRow = orderRows.find((r) => parseText(r['Order ID']) === orderId);
    if (!orderRow) return { success: false, error: 'Related Order not found' };
    const orderStatus = normalizeLifecycle(parseText(orderRow['Order Status']));
    if (isTerminal(orderStatus)) {
      return { success: false, error: `Order is ${orderStatus}` };
    }
    const transition = assertTransition(orderStatus, LIFECYCLE.DISPATCH);
    if (!transition.ok) {
      return { success: false, error: transition.error };
    }
  }

  const updates = {
    'Payment Status': 'Verified',
    'Verified By': user,
    'Verification Date': today,
  };
  if (remark !== undefined) updates['Remark'] = remark;

  await updateRow(SHEET_NAMES.PAYMENTS, rowIndex, updates, {
    expectedIdColumn: 'Payment ID',
    expectedId: paymentId,
  });

  if (orderId) {
    const life = await setOrderLifecycle(orderId, LIFECYCLE.DISPATCH, user);
    if (!life.success) {
      return { success: false, error: life.error };
    }
  }

  logActivity({
    type: 'Payment Verified',
    user,
    message: `Payment ${paymentId} verified${orderId ? ` for Order ${orderId}` : ''}`,
    meta: {
      entityType: 'Payments',
      department: 'Accounts',
      entityId: paymentId,
      orderId,
      oldStatus: currentStatus,
      newStatus: 'Verified',
    },
  });

  // Create Dispatch work item after lifecycle is Dispatch (or warn if no Order ID).
  const dispatchInfo = await ensureDispatchAfterPaymentVerify({ orderId, invoiceId, paymentId, user });

  if (dispatchInfo?.created) {
    logActivity({
      type: 'Dispatch Created',
      user,
      message: `Dispatch ${dispatchInfo.dispatchId} auto-created after payment verification of ${paymentId} for Order ${orderId}`,
      meta: {
        entityType: 'Dispatch',
        department: 'Dispatch',
        entityId: dispatchInfo.dispatchId,
        orderId,
        paymentId,
      },
    });
  }

  return {
    success: true,
    paymentId,
    orderId,
    invoiceId,
    orderLifecycle: orderId ? LIFECYCLE.DISPATCH : undefined,
    dispatch: dispatchInfo,
  };
}

/**
 * Cancels a Payment record.
 * Changes Payment Status = Cancelled (with Cancelled By, Cancelled Date, Cancellation Reason),
 * preserves the original record in the sheet, recalculates invoice/customer outstanding,
 * and logs activity. Does NOT alter operational order lifecycle stage.
 */
export async function cancelPayment(paymentId, user = 'System', { reason } = {}) {
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    return { success: false, error: 'Cancellation reason is required.' };
  }

  const today = todaySheetDate();
  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.PAYMENTS, { forceRefresh: true });

  let rowIndex = -1;
  let rowObj = null;
  for (let i = 0; i < dataRows.length; i++) {
    const obj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      obj[original] = dataRows[i][colIndex];
    });
    if (parseText(obj['Payment ID']) === paymentId) {
      rowIndex = i;
      rowObj = obj;
      break;
    }
  }

  if (rowIndex === -1 || !rowObj) {
    return { success: false, error: 'Payment not found' };
  }

  const currentStatus = parseText(rowObj['Payment Status']) || 'Pending';
  if (['cancelled', 'rejected'].includes(currentStatus.toLowerCase())) {
    return { success: false, error: `Payment is already ${currentStatus}.` };
  }

  const orderId = parseText(rowObj['Order ID']);
  const invoiceId = parseText(rowObj['Invoice ID']);
  const pAmt = parseNumberOrZero(rowObj['Payment Amount']);

  // Ensure cancellation tracking columns exist in Payments sheet
  await ensureColumns(SHEET_NAMES.PAYMENTS, ['Cancellation Reason', 'Cancelled By', 'Cancelled Date']);

  const existingRemark = parseText(rowObj['Remark']);
  const updatedRemark = existingRemark
    ? `${existingRemark} | Cancelled: ${cleanReason}`
    : `Cancelled: ${cleanReason}`;

  const updates = {
    'Payment Status': 'Cancelled',
    'Cancellation Reason': cleanReason,
    'Cancelled By': user,
    'Cancelled Date': today,
    'Remark': updatedRemark,
  };

  await updateRow(SHEET_NAMES.PAYMENTS, rowIndex, updates, {
    expectedIdColumn: 'Payment ID',
    expectedId: paymentId,
  });

  invalidateAllSheetsCache();

  logActivity({
    type: 'Payment Cancelled',
    user,
    message: `Payment ${paymentId} of ₹${pAmt.toLocaleString('en-IN')} cancelled. Reason: ${cleanReason}`,
    meta: {
      entityType: 'Payments',
      department: 'Accounts',
      entityId: paymentId,
      orderId,
      invoiceId,
      cancellationReason: cleanReason,
    },
  });

  return {
    success: true,
    paymentId,
    orderId,
    invoiceId,
    paymentAmount: pAmt,
    paymentStatus: 'Cancelled',
    cancellationReason: cleanReason,
  };
}
