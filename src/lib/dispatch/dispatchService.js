import { readSheet, getRows, appendRows, updateRow } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { generateId } from '@/lib/ids';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';
import { logActivity } from '@/lib/activityLog';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function todaySheetDate() {
  const d = new Date();
  return `${d.getDate()}-${MONTH_NAMES[d.getMonth()]}-${String(d.getFullYear()).slice(2)}`;
}

function serializeDispatch(row) {
  return {
    dispatchId: parseText(row['Dispatch ID']),
    orderId: parseText(row['Order ID']),
    invoiceId: parseText(row['Invoice ID']),
    dispatchNumber: parseText(row['Dispatch Number']),
    dispatchDate: normalizeExcelDate(row['Dispatch Date']) || parseText(row['Dispatch Date']) || '',
    customerId: parseText(row['Customer ID']),
    transporter: parseText(row['Transporter']),
    vehicleNumber: parseText(row['Vehicle Number']),
    lrNumber: parseText(row['LR Number']),
    dispatchQty: parseNumberOrZero(row['Dispatch Qty']),
    dispatchStatus: parseText(row['Dispatch Status']) || 'Pending',
    dispatchAddress: parseText(row['Dispatch Address']),
    preparedBy: parseText(row['Prepared By']),
    approvedBy: parseText(row['Approved By']),
    remark: parseText(row['Remark']),
    __rowIndex: row.__rowIndex,
  };
}

function serializeOrder(row) {
  return {
    orderId: parseText(row['Order ID']),
    orderNumber: parseText(row['Order Number']),
    customerId: parseText(row['Customer ID']),
    customerName: parseText(row['Customer Name']),
    orderStatus: parseText(row['Order Status']) || 'Processing',
    currentStage: parseText(row['Current Stage']) || 'Order Received',
    totalOrderAmount: parseNumberOrZero(row['Total Order Amount']),
  };
}

function serializeInvoice(row) {
  return {
    invoiceId: parseText(row['Invoice ID']),
    invoiceNumber: parseText(row['Invoice Number']),
    orderId: parseText(row['Order ID']),
    customerId: parseText(row['Customer ID']),
    totalInvoiceAmount: parseNumberOrZero(row['Total Invoice Amount']),
    invoiceStatus: parseText(row['Invoice Status']) || 'Draft',
  };
}

export async function getDispatches({ status, orderId, invoiceId } = {}) {
  const rows = await getRows(SHEET_NAMES.DISPATCH);
  let list = rows.filter((r) => String(r['Dispatch ID'] || '').trim() !== '');

  if (status) {
    const wanted = status.toLowerCase();
    list = list.filter((r) => parseText(r['Dispatch Status']).toLowerCase() === wanted);
  }

  if (orderId) {
    list = list.filter((r) => parseText(r['Order ID']) === orderId);
  }

  if (invoiceId) {
    list = list.filter((r) => parseText(r['Invoice ID']) === invoiceId);
  }

  list.sort((a, b) => {
    const dateA = parseText(a['Dispatch Date'] || '');
    const dateB = parseText(b['Dispatch Date'] || '');
    return dateB.localeCompare(dateA);
  });

  return list.map(serializeDispatch);
}

export async function getDispatch(dispatchId) {
  const rows = await getRows(SHEET_NAMES.DISPATCH);
  const row = rows.find((r) => parseText(r['Dispatch ID']) === dispatchId);
  return row ? serializeDispatch(row) : null;
}

export async function checkDispatchEligibility(orderId, invoiceId) {
  const errors = [];

  if (!orderId) {
    return { eligible: false, errors: ['Order ID is required'] };
  }

  const orderRows = await getRows(SHEET_NAMES.ORDERS);
  const orderRow = orderRows.find((r) => parseText(r['Order ID']) === orderId);

  if (!orderRow) {
    return { eligible: false, errors: ['Order not found'] };
  }

  const order = serializeOrder(orderRow);

  if (order.orderStatus.toLowerCase() === 'cancelled') {
    errors.push('Cannot dispatch a cancelled Order');
  }

  if (order.orderStatus.toLowerCase() === 'completed') {
    errors.push('Order is already completed');
  }

  if (invoiceId) {
    const invoiceRows = await getRows(SHEET_NAMES.INVOICES);
    const invoiceRow = invoiceRows.find((r) => parseText(r['Invoice ID']) === invoiceId);

    if (!invoiceRow) {
      errors.push('Invoice not found');
    } else {
      const invoice = serializeInvoice(invoiceRow);
      if (invoice.invoiceStatus.toLowerCase() === 'cancelled') {
        errors.push('Cannot dispatch against a cancelled Invoice');
      }
    }
  }

  const dispatchRows = await getRows(SHEET_NAMES.DISPATCH);
  const existingDispatches = dispatchRows.filter((r) => parseText(r['Order ID']) === orderId);
  if (existingDispatches.length > 0) {
    const pendingDispatch = existingDispatches.find((r) =>
      parseText(r['Dispatch Status']).toLowerCase() !== 'completed' &&
      parseText(r['Dispatch Status']).toLowerCase() !== 'cancelled'
    );
    if (pendingDispatch) {
      errors.push(`Order already has a pending Dispatch: ${parseText(pendingDispatch['Dispatch ID'])}`);
    }
  }

  return {
    eligible: errors.length === 0,
    errors,
    order,
  };
}

export async function createDispatch(dispatchData, user = 'System') {
  const today = todaySheetDate();

  const orderId = dispatchData.orderId;
  const invoiceId = dispatchData.invoiceId || '';

  const eligibility = await checkDispatchEligibility(orderId, invoiceId);
  if (!eligibility.eligible) {
    return { success: false, errors: eligibility.errors };
  }

  const order = eligibility.order;

  const dispatchQty = parseNumberOrZero(dispatchData.dispatchQty);
  if (dispatchQty <= 0) {
    return { success: false, errors: ['Dispatch quantity must be greater than zero'] };
  }

  const dispatchId = await generateId(SHEET_NAMES.DISPATCH);
  const dispatchNumber = dispatchData.dispatchNumber || `DSP-${orderId.slice(-4)}-${today.replace(/-/g, '')}`;

  const dispatchRow = {
    'Dispatch ID': dispatchId,
    'Order ID': orderId,
    'Invoice ID': invoiceId,
    'Dispatch Number': dispatchNumber,
    'Dispatch Date': dispatchData.dispatchDate || today,
    'Customer ID': dispatchData.customerId || order.customerId || '',
    'Transporter': dispatchData.transporter || '',
    'Vehicle Number': dispatchData.vehicleNumber || '',
    'LR Number': dispatchData.lrNumber || '',
    'Dispatch Qty': dispatchQty,
    'Dispatch Status': 'Pending',
    'Dispatch Address': dispatchData.dispatchAddress || '',
    'Prepared By': dispatchData.preparedBy || user,
    'Approved By': '',
    'Remark': dispatchData.remark || '',
  };

  await appendRows(SHEET_NAMES.DISPATCH, [dispatchRow]);

  logActivity({
    type: 'Dispatch Created',
    user,
    message: `Dispatch ${dispatchId} created for Order ${orderId}, Qty: ${dispatchQty}`,
    meta: { entityType: 'Dispatch', department: 'Dispatch', entityId: dispatchId, orderId },
  });

  return {
    success: true,
    dispatchId,
    dispatchNumber,
    orderId,
    invoiceId,
    dispatchQty,
    orderNumber: order.orderNumber,
    customerName: order.customerName,
  };
}

export async function updateDispatch(dispatchId, updates, user = 'System') {
  const { headerRow, headerIndex, dataRows } = await readSheet(SHEET_NAMES.DISPATCH, { forceRefresh: true });

  let rowIndex = -1;
  let oldStatus = '';
  for (let i = 0; i < dataRows.length; i++) {
    const rowObj = {};
    headerIndex.forEach(({ colIndex, original }) => {
      rowObj[original] = dataRows[i][colIndex];
    });
    if (parseText(rowObj['Dispatch ID']) === dispatchId) {
      rowIndex = i;
      oldStatus = parseText(rowObj['Dispatch Status']) || '';
      break;
    }
  }

  if (rowIndex === -1) {
    return { success: false, error: 'Dispatch not found' };
  }

  const allowedFields = [
    'Dispatch Number', 'Dispatch Date', 'Transporter', 'Vehicle Number', 'LR Number',
    'Dispatch Qty', 'Dispatch Status', 'Dispatch Address', 'Prepared By',
    'Approved By', 'Remark', 'Invoice ID',
  ];
  const safeUpdates = {};

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key)) {
      safeUpdates[key] = value;
    }
  }

  await updateRow(SHEET_NAMES.DISPATCH, rowIndex, safeUpdates);

  const newStatus = safeUpdates['Dispatch Status'] || '';
  logActivity({
    type: 'Dispatch Updated',
    user,
    message: `Dispatch ${dispatchId} updated`,
    meta: {
      entityType: 'Dispatch',
      department: 'Dispatch',
      entityId: dispatchId,
      oldStatus: newStatus ? oldStatus : '',
      newStatus,
    },
  });

  return { success: true, dispatchId };
}
