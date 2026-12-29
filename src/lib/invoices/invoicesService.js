import { readSheet, getRows, appendRows, updateRow, updateRows, ensureSheetExists, ensureColumns, invalidateAllSheetsCache } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { setOrderLifecycle, getOrders } from '@/lib/orders/ordersService';
import { LIFECYCLE, normalizeLifecycle, isTerminal, INVOICEABLE_STATUSES, assertTransition, filterByMasterOrLegacyStatus, stageForStatus } from '@/lib/orders/orderLifecycle';
import { resolveDateRange, isDateInRange } from '@/lib/utils/datePresets';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];



function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function serializeInvoice(row, lifecycleMap, customerMap) {
  const orderId = parseText(row['Order ID']);
  const lifecycle = lifecycleMap?.get(orderId) || '';
  return {
    invoiceId: parseText(row['Invoice ID']),
    invoiceNumber: parseText(row['Invoice Number']),
    orderId,
    customerId: parseText(row['Customer ID']),
    customerName: customerMap?.get(orderId) || '',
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
    totalAmount: parseNumber(row['Total Invoice Amount']),
    invoiceStatus: parseText(row['Invoice Status']) || 'Draft',
    paymentTerms: parseText(row['Payment Terms']),
    createdBy: parseText(row['Created By']),
    createdDate: parseText(row['Created Date'] || row['created date']) || '',
    remark: parseText(row['Remark']),
    // Common Order lifecycle resolved via Order ID (single source of truth)
    orderLifecycle: lifecycle || undefined,
    __rowIndex: row.__rowIndex,
  };
}

/**
 * Builds OrderId → lifecycle status and OrderId → customer name maps for
 * list/detail serialization (one read of the Orders sheet).
 */
async function buildLifecycleMap(orderIds, options = {}) {
  const lifecycleMap = new Map();
  const customerMap = new Map();
  if (!orderIds || orderIds.length === 0) return { lifecycleMap, customerMap };
  try {
    const rows = await getRows(SHEET_NAMES.ORDERS, options);
    const wanted = new Set(orderIds);
    for (const r of rows) {
      const oid = parseText(r['Order ID']);
      if (oid && wanted.has(oid)) {
        lifecycleMap.set(oid, normalizeLifecycle(parseText(r['Order Status'])));
        const cname = parseText(r['Customer Name']);
        if (cname) customerMap.set(oid, cname);
      }
    }
  } catch { /* orders unavailable — lifecycle/customer omitted */ }
  return { lifecycleMap, customerMap };
}

export async function getInvoices({ status, orderId, forceRefresh = true } = {}) {
  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.INVOICES, { forceRefresh });
  const rows = dataRows.map((r) => {
    const obj = {};
    headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
      if (original) obj[original] = r[colIndex];
      if (baseNormalized) obj[baseNormalized] = r[colIndex];
    });
    return obj;
  });
  let list = rows.filter((r) => String(r['Invoice ID'] || r['invoice id'] || '').trim() !== '');

  if (orderId) {
    list = list.filter((r) => parseText(r['Order ID']) === orderId);
  }

  list.sort((a, b) => {
    const dateA = parseText(a['Invoice Date'] || a['Created Date'] || '');
    const dateB = parseText(b['Invoice Date'] || b['Created Date'] || '');
    return dateB.localeCompare(dateA);
  });

  const { lifecycleMap, customerMap } = await buildLifecycleMap(
    list.map((r) => parseText(r['Order ID'])).filter(Boolean),
    { forceRefresh }
  );

  if (status) {
    const wanted = parseText(status).trim().toLowerCase();
    if (wanted === 'active' || wanted === 'active invoices' || wanted === 'invoice') {
      list = list.filter((row) => {
        const lc = String(lifecycleMap.get(parseText(row['Order ID'])) || '').trim().toLowerCase();
        return lc === 'invoice';
      });
    } else if (wanted === 'all' || wanted === 'all invoices' || wanted === 'history') {
      // Return all invoices without filtering by stage
    } else {
      list = filterByMasterOrLegacyStatus(
        list,
        wanted,
        (row) => lifecycleMap.get(parseText(row['Order ID'])) || '',
        (row) => parseText(row['Invoice Status'])
      );
    }
  }

  return list.map((row) => serializeInvoice(row, lifecycleMap, customerMap));
}

export async function getInvoicesPage({ status, search, customer, invoiceStatus, dateRange, dateFrom: fDateFrom, dateTo: fDateTo, page, limit } = {}) {
  const allInvoices = await getInvoices({ status });
  const { dateFrom, dateTo } = resolveDateRange(dateRange, fDateFrom, fDateTo);

  const filtered = allInvoices.filter((inv) => {
    if (search) {
      const term = String(search).trim().toLowerCase();
      if (term) {
        const searchable = [
          inv.invoiceId,
          inv.invoiceNumber,
          inv.orderId,
          inv.customerId,
          inv.customerName,
          inv.remark,
        ]
          .join(' ')
          .toLowerCase();
        if (!searchable.includes(term)) return false;
      }
    }

    if (customer) {
      const term = String(customer).trim().toLowerCase();
      if (term && !(inv.customerName || '').toLowerCase().includes(term) && !(inv.customerId || '').toLowerCase().includes(term)) {
        return false;
      }
    }

    if (invoiceStatus && (inv.invoiceStatus || '').toLowerCase() !== invoiceStatus.toLowerCase()) {
      return false;
    }

    if (!isDateInRange(inv.invoiceDate || inv.createdDate, dateFrom, dateTo)) {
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

  const customers = [...new Set(allInvoices.map((i) => i.customerName).filter(Boolean))];
  const statuses = [...new Set(allInvoices.map((i) => i.invoiceStatus).filter(Boolean))];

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
    },
  };
}

export async function getInvoice(invoiceId) {
  if (!invoiceId) return null;
  const target = String(invoiceId).trim().toLowerCase();
  let rows = await getRows(SHEET_NAMES.INVOICES);
  let row = rows.find((r) => {
    const id = parseText(r['Invoice ID']).toLowerCase();
    const num = parseText(r['Invoice Number']).toLowerCase();
    return id === target || num === target;
  });

  // Fallback: If not found in memory cache, force-refresh sheet cache to ensure newly appended invoices are found!
  if (!row) {
    rows = await getRows(SHEET_NAMES.INVOICES, { forceRefresh: true });
    row = rows.find((r) => {
      const id = parseText(r['Invoice ID']).toLowerCase();
      const num = parseText(r['Invoice Number']).toLowerCase();
      return id === target || num === target;
    });
  }

  if (!row) return null;
  const { lifecycleMap, customerMap } = await buildLifecycleMap([parseText(row['Order ID'])].filter(Boolean));
  return serializeInvoice(row, lifecycleMap, customerMap);
}

export async function createInvoice(orderId, session) {
  const {transact} = await import('@/lib/accounts/service');
  return transact({action:'invoice',orderId},session);
}

/**
 * Validates whether an invoice and its parent order can transition
 * into the Payment stage from the Invoice module ("Send to Payment").
 * Note: Draft invoices are allowed from the dedicated `/invoices/[invoiceId]`
 * workflow — sending to Payment transitions Invoice Status from Draft → Sent
 * and Order Status from Invoice → Payment.
 */
export async function validateInvoiceForSendToPayment(invoiceId) {
  if (/^(AI|AL|AP)-/i.test(String(invoiceId).trim())) throw new Error('Managed by Accounts. Use the Accounts workflow.');
  const rows = await getRows(SHEET_NAMES.INVOICES);
  const row = rows.find((r) => parseText(r['Invoice ID']) === invoiceId);
  if (!row) {
    return { success: false, error: 'Invoice not found' };
  }

  const invoice = serializeInvoice(row);
  if (invoice.invoiceStatus.toLowerCase() === 'cancelled') {
    return { success: false, error: 'Cannot send a cancelled Invoice to Payment' };
  }

  const orderRows = await getRows(SHEET_NAMES.ORDERS);
  const orderRow = orderRows.find((r) => parseText(r['Order ID']) === invoice.orderId);
  if (!orderRow) {
    return { success: false, error: 'Related Order not found' };
  }
  const orderStatus = normalizeLifecycle(parseText(orderRow['Order Status']));
  if (isTerminal(orderStatus)) {
    return { success: false, error: `Order is ${orderStatus}` };
  }

  const transition = assertTransition(orderStatus, LIFECYCLE.PAYMENT);
  if (!transition.ok) {
    return { success: false, error: transition.error };
  }

  return { success: true, invoice, row, orderStatus };
}

/**
 * Advances an invoice/order to the Payment stage ("Send to Payment").
 * Common lifecycle: Invoice → Payment.
 */
export async function sendInvoiceToPayment(invoiceId, user = 'System') {
  if (/^(FI|FL|FP|FD|FV)-/.test(String(invoiceId))) throw new Error('Use the order fulfillment controls for this record.');
  const validation = await validateInvoiceForSendToPayment(invoiceId);
  if (!validation.success) {
    return { success: false, error: validation.error };
  }
  const { invoice, row, orderStatus } = validation;

  // Mark invoice Sent (business wording preserved)
  const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.INVOICES, { forceRefresh: true });
  let rowIndex = -1;
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Invoice ID']) === invoiceId) {
      rowIndex = i;
      break;
    }
  }
  if (rowIndex === -1) {
    return { success: false, error: 'Invoice not found' };
  }

  await updateRow(SHEET_NAMES.INVOICES, rowIndex, {
    'Invoice Status': 'Sent',
    'Remark': parseText(row['Remark']) || '',
  });

  // Idempotently create real Payments record
  try {
    const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.PAYMENTS);
    let existingPayment = false;
    for (const r of dataRows) {
      const rowObj = {};
      headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
        if (original) rowObj[original] = r[colIndex];
        if (baseNormalized) rowObj[baseNormalized] = r[colIndex];
      });
      const invId = parseText(rowObj['Invoice ID'] || rowObj['invoice id']);
      const ordId = parseText(rowObj['Order ID'] || rowObj['order id']);
      if (invId === invoiceId || ordId === invoice.orderId) {
        existingPayment = true;
        break;
      }
    }
    if (!existingPayment) {
      const today = todaySheetDate();
      const paymentId = await generateId(SHEET_NAMES.PAYMENTS);
      let effAmount = parseNumberOrZero(invoice.totalInvoiceAmount);
      if (effAmount <= 0) {
        try {
          const { resolveInvoiceTotalAmount } = await import('@/lib/payments/paymentsService');
          effAmount = await resolveInvoiceTotalAmount(invoiceId, invoice.orderId, row);
        } catch { /* fallback */ }
      }
      const paymentRow = {
        'Payment ID': paymentId,
        'Invoice ID': invoiceId,
        'Order ID': invoice.orderId,
        'Customer ID': invoice.customerId || '',
        'Invoice Amount': effAmount,
        'Payment Amount': effAmount,
        'Payment Date': today,
        'Payment Mode': '',
        'Transaction Reference': '',
        'Bank': '',
        'Payment Status': 'Pending',
        'Verified By': '',
        'Verification Date': '',
        'Remark': '',
        'Created Date': today,
      };
      await appendRows(SHEET_NAMES.PAYMENTS, [paymentRow]);
    }
  } catch (err) {
    console.warn('[invoices] Failed to create payment row:', err.message);
  }

  const life = await setOrderLifecycle(invoice.orderId, LIFECYCLE.PAYMENT, user);
  if (!life.success) {
    return { success: false, error: life.error };
  }

  logActivity({
    type: 'Invoice Sent to Payment',
    user,
    message: `Invoice ${invoice.invoiceNumber} sent to Payment for Order ${invoice.orderId}`,
    meta: {
      entityType: 'Invoices',
      department: 'Billing',
      entityId: invoiceId,
      orderId: invoice.orderId,
      oldStatus: orderStatus,
      newStatus: LIFECYCLE.PAYMENT,
    },
  });

  return {
    success: true,
    invoiceId,
    invoiceNumber: invoice.invoiceNumber,
    orderId: invoice.orderId,
    orderLifecycle: LIFECYCLE.PAYMENT,
  };
}

export async function updateInvoice(invoiceId, updates, user = 'System') {
  if (/^(FI|FL|FP|FD|FV)-/.test(String(invoiceId))) throw new Error('Use the order fulfillment controls for this record.');
  if (/^(AI|AL|AP)-/i.test(String(invoiceId).trim())) throw new Error('Managed by Accounts. Use the Accounts workflow.');
  const today = todaySheetDate();

  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.INVOICES, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Invoice ID']) === invoiceId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Invoice Status']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Invoice not found' };
  }

  const allowedFields = [
    'Invoice Number', 'Invoice Date', 'Billing Type', 'Billing Address',
    'Shipping Address', 'GST No', 'Basic Amount', 'GST Amount', 'Other Amount',
    'Discount', 'Total Invoice Amount', 'Invoice Status', 'Payment Terms', 'Remark',
  ];
  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  await updateRow(SHEET_NAMES.INVOICES, rowIndex, safeUpdates);

  const newStatus = safeUpdates['Invoice Status'] || '';
  logActivity({
    type: 'Invoice Updated',
    user,
    message: `Invoice ${invoiceId} updated`,
    meta: {
      entityType: 'Invoices',
      department: 'Billing',
      entityId: invoiceId,
      oldStatus: newStatus ? oldStatus : '',
      newStatus,
    },
  });

  return { success: true, invoiceId };
}

export async function recalculateInvoiceTotals(invoiceId) {
  const { getInvoiceItems } = await import('@/lib/invoices/invoiceItemsService');
  const items = await getInvoiceItems(invoiceId);
  let basicAmount = 0;
  let gstAmount = 0;

  for (const item of items) {
    const qty = parseNumberOrZero(item.quantity);
    const unitPrice = parseNumberOrZero(item.unitPrice);
    const discount = parseNumberOrZero(item.discount);
    const gstRate = parseNumberOrZero(item.gstRate);
    const itemBasic = item.basicAmount || (qty * unitPrice - discount);
    const itemGst = item.gstAmount || (itemBasic * (gstRate / 100));
    basicAmount += itemBasic;
    gstAmount += itemGst;
  }
  const totalInvoiceAmount = basicAmount + gstAmount;

  await updateInvoice(invoiceId, {
    'Basic Amount': basicAmount,
    'GST Amount': gstAmount,
    'Total Invoice Amount': totalInvoiceAmount,
  });

  return { basicAmount, gstAmount, totalInvoiceAmount };
}
