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

function serializePayment(row) {
  return {
    paymentId: parseText(row['Payment ID']),
    invoiceId: parseText(row['Invoice ID']),
    orderId: parseText(row['Order ID']),
    customerId: parseText(row['Customer ID']),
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
    __rowIndex: row.__rowIndex,
  };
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

/**
 * Calculates payment status for an invoice based on its payments.
 * Returns { totalPaid, balance, paymentStatus }
 */
function calculatePaymentStatus(invoiceAmount, payments) {
  const totalPaid = payments.reduce((sum, p) => {
    if (parseText(p['Payment Status']).toLowerCase() === 'verified' ||
        parseText(p['Payment Status']).toLowerCase() === 'cleared') {
      return sum + parseNumberOrZero(p['Payment Amount']);
    }
    return sum;
  }, 0);

  const balance = Math.max(invoiceAmount - totalPaid, 0);
  let paymentStatus = 'Unpaid';
  if (totalPaid >= invoiceAmount && invoiceAmount > 0) {
    paymentStatus = 'Paid';
  } else if (totalPaid > 0) {
    paymentStatus = 'Partially Paid';
  }

  return { totalPaid, balance, paymentStatus };
}

export async function getPayments({ invoiceId, status } = {}) {
  const rows = await getRows(SHEET_NAMES.PAYMENTS);
  let list = rows.filter((r) => String(r['Payment ID'] || '').trim() !== '');

  if (invoiceId) {
    list = list.filter((r) => parseText(r['Invoice ID']) === invoiceId);
  }

  if (status) {
    const wanted = status.toLowerCase();
    list = list.filter((r) => parseText(r['Payment Status']).toLowerCase() === wanted);
  }

  list.sort((a, b) => {
    const dateA = parseText(a['Payment Date'] || a['Created Date'] || '');
    const dateB = parseText(b['Payment Date'] || b['Created Date'] || '');
    return dateB.localeCompare(dateA);
  });

  return list.map(serializePayment);
}

export async function getPayment(paymentId) {
  const rows = await getRows(SHEET_NAMES.PAYMENTS);
  const row = rows.find((r) => parseText(r['Payment ID']) === paymentId);
  return row ? serializePayment(row) : null;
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

  return {
    invoiceId: invoice.invoiceId,
    invoiceNumber: invoice.invoiceNumber,
    orderId: invoice.orderId,
    invoiceAmount: invoice.totalInvoiceAmount,
    totalPaid,
    balance,
    paymentStatus,
    payments: invoicePayments.map(serializePayment),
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

  await updateRow(SHEET_NAMES.PAYMENTS, rowIndex, safeUpdates);

  const newStatus = safeUpdates['Payment Status'] || '';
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
