import { readSheet, getRows, appendRows, updateRow, updateRows, ensureSheetExists, ensureColumns, invalidateAllSheetsCache } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { calculateItemAmounts } from '@/lib/invoices/invoiceItemsService';
import { setOrderLifecycle, getOrders } from '@/lib/orders/ordersService';
import { LIFECYCLE, normalizeLifecycle, isTerminal, INVOICEABLE_STATUSES, assertTransition, filterByMasterOrLegacyStatus, stageForStatus } from '@/lib/orders/orderLifecycle';
import { resolveDateRange, isDateInRange } from '@/lib/utils/datePresets';
import { triggerEmailNotification, EMAIL_EVENTS } from '@/lib/email/emailService';
import { getFinancialSummaryEngine } from '@/lib/payments/financialSummaryService';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const ORDER_ITEM_FULFILLMENT_COLUMNS = ['Invoiced Qty', 'Dispatched Qty', 'Delivered Qty'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function todayISODate() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

function currentKolkataTimestamp() {
  const now = new Date();
  const options = {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  };
  const formatter = new Intl.DateTimeFormat('en-GB', options);
  const parts = formatter.formatToParts(now);
  const partMap = {};
  parts.forEach(({ type, value }) => {
    partMap[type] = value;
  });
  return `${partMap.day}/${partMap.month}/${partMap.year} ${partMap.hour}:${partMap.minute}:${partMap.second}`;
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

function serializeOrder(row) {
  return {
    orderId: parseText(row['Order ID']),
    quotationNo: parseText(row['Quotation No']),
    orderNumber: parseText(row['Order Number']),
    customerId: parseText(row['Customer ID']),
    customerName: parseText(row['Customer Name']),
    orderDate: normalizeExcelDate(row['Order Date']) || parseText(row['Order Date']) || '',
    paymentTerms: parseText(row['Payment Terms']),
    termsOfDelivery: parseText(row['Terms Of Delivery']),
    orderValue: parseNumber(row['Order Value']),
    gstAmount: parseNumber(row['GST Amount']),
    totalOrderAmount: parseNumber(row['Total Order Amount']),
    orderStatus: normalizeLifecycle(parseText(row['Order Status'])),
    currentStage: stageForStatus(parseText(row['Order Status'])),
  };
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

async function getOrderItemsForInvoice(orderId) {
  const rows = await getRows(SHEET_NAMES.ORDER_ITEMS);
  return rows
    .filter((r) => parseText(r['Order ID']) === orderId)
    .map((r) => ({
      orderItemId: parseText(r['Order Item ID']),
      partNo: parseText(r['Part No']),
      description: parseText(r['Description']),
      hsnCode: parseText(r['HSN Code']),
      uom: parseText(r['UOM']),
      orderedQty: parseNumberOrZero(r['Ordered Qty']),
      requiredQty: parseNumberOrZero(r['Required Qty']) || parseNumberOrZero(r['Ordered Qty']),
      availableQty: parseNumberOrZero(r['Available Qty']),
      invoicedQty: parseNumberOrZero(r['Invoiced Qty']),
      unitPrice: parseNumberOrZero(r['Unit Price']),
      gstRate: parseNumberOrZero(r['GST Rate']),
      basicAmount: parseNumberOrZero(r['Basic Amount']),
      gstAmount: parseNumberOrZero(r['GST Amount']),
      totalAmount: parseNumberOrZero(r['Total Amount']),
      itemStatus: parseText(r['Item Status']),
      __rowIndex: r.__rowIndex,
    }));
}

/**
 * Creates an invoice for the invoiceable quantity of an order.
 *
 * Partial fulfillment: only invoices min(remaining, available) per item —
 * never invoices unavailable or already-invoiced quantity.
 * Advances the common Order lifecycle → Invoice.
 */
export async function createInvoice(orderId, user = 'System', options = {}) {
  const today = todaySheetDate();
  const todayISO = todayISODate();
  const forceFull = options.forceFull === true;

  const orderRows = await getRows(SHEET_NAMES.ORDERS);
  const orderRow = orderRows.find((r) => parseText(r['Order ID']) === orderId);

  if (!orderRow) {
    return { success: false, error: 'Order not found' };
  }

  const order = serializeOrder(orderRow);

  if (isTerminal(order.orderStatus)) {
    return { success: false, error: `Cannot create invoice for ${order.orderStatus} Order` };
  }

  if (!INVOICEABLE_STATUSES.has(order.orderStatus)) {
    return {
      success: false,
      error: `Order status is "${order.orderStatus}" — invoice can only be created before the Payment stage.`,
    };
  }

  const existingInvoices = await getRows(SHEET_NAMES.INVOICES);
  const duplicateInvoice = existingInvoices.find((row) =>
    parseText(row['Order ID']) === orderId &&
    parseText(row['Invoice Status']).toLowerCase() !== 'cancelled'
  );

  const orderItemsPre = await getOrderItemsForInvoice(orderId);
  if (orderItemsPre.length === 0) {
    return { success: false, error: 'Order has no items to invoice.' };
  }

  // Only one active (non-cancelled) invoice may exist per order. If a
  // non-cancelled invoice already exists, creating a second one is rejected.
  // Partial fulfillment is handled by invoicing all currently available
  // quantity within a single createInvoice call (respecting forceFull and
  // per-item available stock), and by adding further items to the existing
  // invoice via addInvoiceItem / updateInvoiceItem.
  if (duplicateInvoice) {
    return {
      success: false,
      error: `Invoice already exists for this Order: ${parseText(duplicateInvoice['Invoice Number'])}`,
      existingInvoiceId: parseText(duplicateInvoice['Invoice ID']),
      existingInvoiceNumber: parseText(duplicateInvoice['Invoice Number']),
    };
  }

  // Mandatory Customer Previous Outstanding Check (Backend Gating)
  const confirmPreviousOutstanding = options.confirmPreviousOutstanding === true;
  const engine = await getFinancialSummaryEngine({ ordersRows: orderRows, invoiceRows: existingInvoices });
  const custOutstanding = engine.getCustomerOutstandingSummary(orderId, order.customerId, order.customerName, order.gstNo);

  if (custOutstanding.previousOutstanding > 0.01 && !confirmPreviousOutstanding) {
    return {
      success: false,
      requiresConfirmation: true,
      error: `Customer ${order.customerName || ''} has pending payment of ₹${custOutstanding.previousOutstanding.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} from previous orders. Confirmation required before generating invoice.`,
      previousOutstanding: custOutstanding.previousOutstanding,
      unpaidOrders: custOutstanding.orders,
      customerName: order.customerName,
      orderId,
    };
  }

  const orderItems = orderItemsPre;

  // Compute invoiceable lines (partial fulfillment aware)
  const invoiceLines = [];
  for (const oi of orderItems) {
    const ordered = oi.requiredQty || oi.orderedQty || 0;
    const invoiced = oi.invoicedQty || 0;
    const remaining = Math.max(ordered - invoiced, 0);
    if (remaining <= 0) continue;

    let qty;
    if (forceFull) {
      qty = remaining;
    } else {
      // Never invoice unavailable quantity
      qty = Math.min(remaining, Math.max(oi.availableQty || 0, 0));
    }
    if (qty <= 0) continue;

    const unitPrice = oi.unitPrice || 0;
    const gstRate = oi.gstRate || 0;
    const discount = 0;
    const { basicAmount, gstAmount, totalAmount } = calculateItemAmounts(qty, unitPrice, discount, gstRate);
    invoiceLines.push({ ...oi, invoiceQty: qty, unitPrice, gstRate, discount, basicAmount, gstAmount, totalAmount });
  }

  if (invoiceLines.length === 0) {
    return {
      success: false,
      error: 'No invoiceable quantity. All items are fully invoiced or no stock is available.',
    };
  }

  let totalBasic = 0;
  let totalGst = 0;
  for (const line of invoiceLines) {
    totalBasic += line.basicAmount;
    totalGst += line.gstAmount;
  }
  const totalAmount = totalBasic + totalGst;

  const invoiceId = await generateId(SHEET_NAMES.INVOICES);
  const invoiceNumber = `INV-${todayISO.replace(/-/g, '')}-${invoiceId.split('-').pop()}`;

  const invoiceRow = {
    'Invoice ID': invoiceId,
    'Invoice Number': invoiceNumber,
    'Order ID': orderId,
    'Customer ID': order.customerId,
    'Invoice Date': today,
    'Billing Type': '',
    'Billing Address': '',
    'Shipping Address': '',
    'GST No': '',
    'Basic Amount': totalBasic,
    'GST Amount': totalGst,
    'Other Amount': 0,
    'Discount': 0,
    'Total Invoice Amount': totalAmount,
    'Invoice Status': 'Draft',
    'Payment Terms': order.paymentTerms,
    'Created By': user,
    'Created Date': currentKolkataTimestamp(),
    'Remark': '',
  };

  await appendRows(SHEET_NAMES.INVOICES, [invoiceRow]);

  // Create Invoice_Items from invoiceable lines
  await ensureSheetExists(SHEET_NAMES.INVOICE_ITEMS, [
    'Invoice Item ID', 'Invoice ID', 'Part No', 'Description', 'HSN Code', 'UOM',
    'Quantity', 'Unit Price', 'Discount', 'GST Rate',
    'Basic Amount', 'GST Amount', 'Total Amount', 'Source',
  ]);

  const existingItemIds = [];
  try {
    const iiRows = await getRows(SHEET_NAMES.INVOICE_ITEMS);
    existingItemIds.push(...iiRows.map((r) => parseText(r['Invoice Item ID'])).filter(Boolean));
  } catch { /* first item */ }

  const invoiceItemRows = [];
  for (const line of invoiceLines) {
    const itemId = await generateId(SHEET_NAMES.INVOICE_ITEMS, existingItemIds);
    existingItemIds.push(itemId);
    invoiceItemRows.push({
      'Invoice Item ID': itemId,
      'Invoice ID': invoiceId,
      'Part No': line.partNo || '',
      'Description': line.description || '',
      'HSN Code': line.hsnCode || '',
      'UOM': line.uom || '',
      'Quantity': line.invoiceQty,
      'Unit Price': line.unitPrice,
      'Discount': line.discount,
      'GST Rate': line.gstRate,
      'Basic Amount': line.basicAmount,
      'GST Amount': line.gstAmount,
      'Total Amount': line.totalAmount,
      'Source': 'Order Item',
    });
  }
  if (invoiceItemRows.length > 0) {
    await appendRows(SHEET_NAMES.INVOICE_ITEMS, invoiceItemRows);
  }

  // Persist Invoiced Qty on Order_Items (partial fulfillment tracking).
  // All rows are located in ONE fresh read, verified by Order Item ID and
  // written in ONE batched request (no full sheet re-read per item).
  try {
    await ensureColumns(SHEET_NAMES.ORDER_ITEMS, ORDER_ITEM_FULFILLMENT_COLUMNS);
    const { headerIndex, dataRows } = await readSheet(SHEET_NAMES.ORDER_ITEMS, { forceRefresh: true });
    const idCol = headerIndex.find((h) => h.baseNormalized === 'order item id');
    if (idCol) {
      const updates = [];
      for (const line of invoiceLines) {
        // Find fresh row by Order Item ID
        for (let i = 0; i < dataRows.length; i++) {
          const currentId = parseText(dataRows[i][idCol.colIndex] ?? '');
          if (currentId && currentId === line.orderItemId) {
            const prev = parseNumberOrZero(dataRows[i][
              headerIndex.find((h) => h.baseNormalized === 'invoiced qty')?.colIndex
            ]);
            updates.push({
              rowIndex: i,
              values: { 'Invoiced Qty': prev + line.invoiceQty },
              expectedId: line.orderItemId,
            });
            break;
          }
        }
      }
      if (updates.length > 0) {
        await updateRows(SHEET_NAMES.ORDER_ITEMS, updates, { expectedIdColumn: 'Order Item ID' });
      }
    }
  } catch (err) {
    console.warn('[invoices] Could not update Invoiced Qty:', err.message);
  }

  // Advance common lifecycle → Invoice
  const transition = assertTransition(order.orderStatus, LIFECYCLE.INVOICE);
  if (transition.ok) {
    try {
      const lifeRes = await setOrderLifecycle(orderId, LIFECYCLE.INVOICE, user, { force: true });
      if (!lifeRes?.success) {
        console.warn('[invoices] Lifecycle transition warning:', lifeRes?.error);
      }
    } catch (err) {
      console.warn('[invoices] Lifecycle transition failed:', err.message);
    }
  }

  const partial = invoiceLines.some((l) => l.invoiceQty < ((l.requiredQty || l.orderedQty || 0) - (l.invoicedQty || 0)));

  logActivity({
    type: custOutstanding.previousOutstanding > 0.01 ? 'Invoice Created (Outstanding Confirmed)' : 'Invoice Created',
    user,
    message: `Invoice ${invoiceNumber} created for Order ${orderId}, Customer ${order.customerName}, Amount ${totalAmount}${partial ? ' (partial)' : ''}${custOutstanding.previousOutstanding > 0.01 ? ` [Confirmed Previous Outstanding: ₹${custOutstanding.previousOutstanding}]` : ''}`,
    meta: { entityType: 'Invoices', department: 'Billing', entityId: invoiceId, orderId, previousOutstanding: custOutstanding.previousOutstanding },
  });

  triggerEmailNotification({
    event: EMAIL_EVENTS.INVOICE_CREATED,
    orderId,
    previousStage: order.orderStatus || 'Processing',
    newStage: 'Invoice',
    recordData: {
      id: invoiceId,
      invoiceNumber,
      customerName: order.customerName,
      totalInvoiceAmount: totalAmount,
      orderStatus: 'Invoice',
    },
    extraDetails: { user, recordId: invoiceId },
  });

  invalidateAllSheetsCache();

  return {
    success: true,
    invoiceId,
    invoiceNumber,
    orderId,
    customerName: order.customerName,
    totalAmount,
    partial,
    lines: invoiceLines.length,
  };
}

/**
 * Validates whether an invoice and its parent order can transition
 * into the Payment stage from the Invoice module ("Send to Payment").
 * Note: Draft invoices are allowed from the dedicated `/invoices/[invoiceId]`
 * workflow — sending to Payment transitions Invoice Status from Draft → Sent
 * and Order Status from Invoice → Payment.
 */
export async function validateInvoiceForSendToPayment(invoiceId) {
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
