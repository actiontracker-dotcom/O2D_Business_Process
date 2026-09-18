import { readSheet, getRows, appendRows, updateRow, ensureSheetExists } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';
import { calculateItemAmounts } from '@/lib/invoices/invoiceItemsService';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function todayISODate() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

function serializeInvoice(row) {
  return {
    invoiceId: parseText(row['Invoice ID']),
    invoiceNumber: parseText(row['Invoice Number']),
    orderId: parseText(row['Order ID']),
    customerId: parseText(row['Customer ID']),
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
    createdDate: normalizeExcelDate(row['Created Date']) || parseText(row['Created Date']) || '',
    remark: parseText(row['Remark']),
    __rowIndex: row.__rowIndex,
  };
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
    orderStatus: parseText(row['Order Status']) || 'Processing',
    currentStage: parseText(row['Current Stage']) || 'Order Received',
  };
}

export async function getInvoices({ status, orderId } = {}) {
  const rows = await getRows(SHEET_NAMES.INVOICES);
  let list = rows.filter((r) => String(r['Invoice ID'] || '').trim() !== '');

  if (status) {
    const wanted = status.toLowerCase();
    list = list.filter((r) => parseText(r['Invoice Status']).toLowerCase() === wanted);
  }

  if (orderId) {
    list = list.filter((r) => parseText(r['Order ID']) === orderId);
  }

  list.sort((a, b) => {
    const dateA = parseText(a['Invoice Date'] || a['Created Date'] || '');
    const dateB = parseText(b['Invoice Date'] || b['Created Date'] || '');
    return dateB.localeCompare(dateA);
  });

  return list.map(serializeInvoice);
}

export async function getInvoice(invoiceId) {
  const rows = await getRows(SHEET_NAMES.INVOICES);
  const row = rows.find((r) => parseText(r['Invoice ID']) === invoiceId);
  return row ? serializeInvoice(row) : null;
}

export async function createInvoice(orderId, user = 'System') {
  const today = todaySheetDate();
  const todayISO = todayISODate();

  const orderRows = await getRows(SHEET_NAMES.ORDERS);
  const orderRow = orderRows.find((r) => parseText(r['Order ID']) === orderId);

  if (!orderRow) {
    return { success: false, error: 'Order not found' };
  }

  const order = serializeOrder(orderRow);

  if (order.orderStatus.toLowerCase() === 'cancelled') {
    return { success: false, error: 'Cannot create invoice for cancelled Order' };
  }

  const existingInvoices = await getRows(SHEET_NAMES.INVOICES);
  const duplicateInvoice = existingInvoices.find((row) =>
    parseText(row['Order ID']) === orderId &&
    parseText(row['Invoice Status']).toLowerCase() !== 'cancelled'
  );

  if (duplicateInvoice) {
    return {
      success: false,
      error: `Invoice already exists for this Order: ${parseText(duplicateInvoice['Invoice Number'])}`,
      existingInvoiceId: parseText(duplicateInvoice['Invoice ID']),
      existingInvoiceNumber: parseText(duplicateInvoice['Invoice Number']),
    };
  }

  const orderItems = await getOrderItemsForInvoice(orderId);
  let totalBasic = 0;
  let totalGst = 0;
  for (const item of orderItems) {
    totalBasic += parseNumberOrZero(item.basicAmount);
    totalGst += parseNumberOrZero(item.gstAmount);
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
    'Created Date': today,
    'Remark': '',
  };

  await appendRows(SHEET_NAMES.INVOICES, [invoiceRow]);

  // Create Invoice_Items from Order_Items
  if (orderItems.length > 0) {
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
    for (const oi of orderItems) {
      const itemId = await generateId(SHEET_NAMES.INVOICE_ITEMS, existingItemIds);
      existingItemIds.push(itemId);
      const qty = oi.orderedQty || 0;
      const unitPrice = oi.unitPrice || 0;
      const gstRate = oi.gstRate || 0;
      const discount = 0;
      const { basicAmount, gstAmount, totalAmount: itemTotal } = calculateItemAmounts(qty, unitPrice, discount, gstRate);
      invoiceItemRows.push({
        'Invoice Item ID': itemId,
        'Invoice ID': invoiceId,
        'Part No': oi.partNo || '',
        'Description': oi.description || '',
        'HSN Code': oi.hsnCode || '',
        'UOM': oi.uom || '',
        'Quantity': qty,
        'Unit Price': unitPrice,
        'Discount': discount,
        'GST Rate': gstRate,
        'Basic Amount': basicAmount,
        'GST Amount': gstAmount,
        'Total Amount': itemTotal,
        'Source': 'Order Item',
      });
    }
    if (invoiceItemRows.length > 0) {
      await appendRows(SHEET_NAMES.INVOICE_ITEMS, invoiceItemRows);
    }
  }

  logActivity({
    type: 'Invoice Created',
    user,
    message: `Invoice ${invoiceNumber} created for Order ${orderId}, Customer ${order.customerName}, Amount ${totalAmount}`,
    meta: { entityType: 'Invoices', department: 'Billing', entityId: invoiceId, orderId },
  });

  return {
    success: true,
    invoiceId,
    invoiceNumber,
    orderId,
    customerName: order.customerName,
    totalAmount,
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
      unitPrice: parseNumberOrZero(r['Unit Price']),
      gstRate: parseNumberOrZero(r['GST Rate']),
      basicAmount: parseNumberOrZero(r['Basic Amount']),
      gstAmount: parseNumberOrZero(r['GST Amount']),
      totalAmount: parseNumberOrZero(r['Total Amount']),
      itemStatus: parseText(r['Item Status']),
    }));
}
